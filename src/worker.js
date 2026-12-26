import widgetSource from "./widget.txt";
import { STORE, CATALOGUE, buildSystemPrompt } from "./kb.js";
import { chat, synthesize, transcribe, isHardQuestion } from "./providers.js";

const ALLOWED_ORIGIN = "*";
const MAX_MESSAGES = 10;
const MAX_CHARS = 1200;

function corsHeaders(extra = {}) {
  return {
    "access-control-allow-origin": ALLOWED_ORIGIN,
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    ...extra,
  };
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: corsHeaders({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }),
  });
}

function clientIp(request) {
  return request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "unknown";
}

function dayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

// ---------- KV: catalogue cache + counters ----------

async function getCatalogue(env) {
  try {
    const cached = await env.BOT_KV.get("catalogue:v1", "json");
    if (cached && Array.isArray(cached.items) && cached.items.length) return cached.items;
  } catch (_) {}

  const domain = (env.STORE_DOMAIN || "").trim();
  if (domain) {
    try {
      const resp = await fetch(`https://${domain}/products.json?limit=250`, {
        headers: { "user-agent": "electroholic-bot/1.0" },
        cf: { cacheTtl: 600 },
      });
      if (resp.ok) {
        const data = await resp.json();
        const items = (data.products || []).map((p) => {
          const variant = (p.variants || [])[0] || {};
          const price = variant.price ? `${Number(variant.price).toFixed(3)} د.ك` : "";
          const plain = String(p.body_html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 220);
          return {
            name: p.title,
            desc: plain,
            price,
            url: `https://${domain}/products/${p.handle}`,
          };
        });
        if (items.length) {
          try { await env.BOT_KV.put("catalogue:v1", JSON.stringify({ at: Date.now(), items }), { expirationTtl: 21600 }); } catch (_) {}
          return items;
        }
      }
    } catch (_) {}
  }
  return CATALOGUE;
}

async function bumpCounter(env, key, ttl) {
  let n = 0;
  try {
    n = Number((await env.BOT_KV.get(key)) || 0);
  } catch (_) {}
  n += 1;
  try { await env.BOT_KV.put(key, String(n), { expirationTtl: ttl }); } catch (_) {}
  return n;
}

async function checkLimits(env, request) {
  const perHour = Number(env.CHAT_PER_HOUR || 40);
  const perDayGlobal = Number(env.CHAT_PER_DAY_GLOBAL || 400);
  const ip = clientIp(request);
  const hourBucket = new Date().toISOString().slice(0, 13);
  const ipCount = await bumpCounter(env, `rl:ip:${ip}:${hourBucket}`, 3700);
  if (ipCount > perHour) {
    return { ok: false, status: 429, message: "وصلت حد الرسائل لهذي الساعة. جرّب بعد شوي أو اتصل على 94198912." };
  }
  const globalCount = await bumpCounter(env, `rl:day:${dayKey()}`, 90000);
  if (globalCount > perDayGlobal) {
    return { ok: false, status: 429, message: "المساعد مشغول حاليًا. اتصل على 94198912 ونخدمك." };
  }
  return { ok: true };
}

// ---------- chat ----------

async function handleChat(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad json" }, 400); }

  const incoming = Array.isArray(body.messages) ? body.messages : [];
  if (!incoming.length) return json({ error: "no messages" }, 400);

  const trimmed = incoming
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-MAX_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
  if (!trimmed.length) return json({ error: "no messages" }, 400);

  const limit = await checkLimits(env, request);
  if (!limit.ok) return json({ error: "rate_limited", message: limit.message }, limit.status);

  const products = await getCatalogue(env);
  const messages = [{ role: "system", content: buildSystemPrompt(products) }, ...trimmed];

  const lastUser = trimmed.filter((m) => m.role === "user").pop()?.content || "";
  const opts = { temperature: 0.6, maxTokens: isHardQuestion(lastUser) ? 460 : 320 };

  if (body.stream === false) {
    let text = "";
    let provider = "";
    for await (const chunk of chat(env, messages, opts)) {
      provider = chunk.provider;
      text += chunk.text;
    }
    return json({ reply: text.trim(), provider });
  }

  const encoder = new TextEncoder();
  let provider = "";
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      try {
        for await (const chunk of chat(env, messages, opts)) {
          provider = chunk.provider;
          if (chunk.first) send({ provider: chunk.provider });
          send({ t: chunk.text });
        }
        send({ done: true, provider });
      } catch (e) {
        send({ error: true, message: "تعذر الرد الحين. اتصل على 94198912." });
      } finally {
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: corsHeaders({
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    }),
  });
}

// ---------- voice ----------

async function handleTts(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad json" }, 400); }
  const text = String(body.text || "").trim();
  if (!text) return json({ error: "no text" }, 400);
  const limit = await bumpCounter(env, `tts:${clientIp(request)}:${dayKey()}`, 90000);
  if (limit > 120) return new Response(null, { status: 204, headers: corsHeaders() });
  try {
    const { audio, provider } = await synthesize(env, text);
    return new Response(audio, {
      headers: corsHeaders({ "content-type": "audio/wav", "x-tts-provider": provider, "cache-control": "no-store" }),
    });
  } catch (e) {
    return new Response(null, { status: 204, headers: corsHeaders({ "x-tts-error": "unavailable" }) });
  }
}

async function handleStt(request, env) {
  const ct = request.headers.get("content-type") || "";
  let audioBuffer;
  let contentType = "audio/webm";
  try {
    if (ct.includes("application/json")) {
      const body = await request.json();
      const b64 = String(body.audio || "").split(",").pop();
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      audioBuffer = out.buffer;
      contentType = body.mime || "audio/webm";
    } else {
      const form = await request.formData();
      const file = form.get("audio") || form.get("file");
      if (!file || typeof file === "string") return json({ error: "no audio" }, 400);
      audioBuffer = await file.arrayBuffer();
      contentType = file.type || "audio/webm";
    }
  } catch (e) {
    return json({ error: "bad audio body" }, 400);
  }
  if (!audioBuffer || audioBuffer.byteLength < 1200) return json({ error: "too short" }, 400);
  if (audioBuffer.byteLength > 8 * 1024 * 1024) return json({ error: "too large" }, 413);

  const limit = await bumpCounter(env, `stt:${clientIp(request)}:${dayKey()}`, 90000);
  if (limit > 150) return json({ error: "rate_limited" }, 429);

  try {
    const text = await transcribe(env, audioBuffer, contentType, "ar");
    return json({ text });
  } catch (e) {
    return json({ error: "stt_failed", detail: String(e.message || e) }, 502);
  }
}

// ---------- pages ----------

function landingPage() {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${STORE.brandAr} — AI Assistant</title>
<style>
  :root { color-scheme: dark; }
  body { margin:0; min-height:100dvh; background:#0d0d0d; color:#f2ece1;
    font-family: -apple-system, "SF Arabic", "Segoe UI", Tahoma, sans-serif; }
  .hero { max-width: 760px; margin: 0 auto; padding: 56px 22px 140px; }
  h1 { font-size: 30px; margin: 0 0 10px; letter-spacing: .2px; }
  p { color:#b9b0a2; line-height: 1.9; font-size: 15px; }
  .card { border:1px solid #262626; background:#141414; border-radius:16px; padding:18px; margin-top:18px; }
  code { background:#1d1d1d; padding:2px 6px; border-radius:6px; font-size:13px; }
  .ok { color:#8bd18b; }
</style>
</head>
<body>
  <div class="hero">
    <h1>${STORE.brandAr} <span style="color:#c8a45c">AI Assistant</span></h1>
    <p>صفحة تجربة المساعد الذكي. اضغط الزر أسفل يمين الشاشة، أو استخدم المايك للتكلم.</p>
    <div class="card">
      <p>الحالة: <span class="ok" id="status">جاري الفحص…</span></p>
      <p>السطر اللي يتركب في المتجر:</p>
      <p><code>&lt;script src="/widget.js" defer&gt;&lt;/script&gt;</code></p>
    </div>
  </div>
  <script src="/widget.js" defer></script>
  <script>
    fetch('/api/health').then(r=>r.json()).then(j=>{
      document.getElementById('status').textContent = j.ok ? 'شغال — ' + (j.providers||[]).join(', ') : 'مشكلة';
    }).catch(()=>{ document.getElementById('status').textContent = 'مشكلة في الاتصال'; });
  </script>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });

    try {
      switch (url.pathname) {
        case "/":
          return new Response(landingPage(), {
            headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
          });
        case "/widget.js":
          return new Response(widgetSource, {
            headers: corsHeaders({
              "content-type": "application/javascript; charset=utf-8",
              "cache-control": "public, max-age=300",
            }),
          });
        case "/api/health": {
          const providers = [];
          if (env.GEMINI_KEY) providers.push("gemini");
          if (env.GROQ_KEY) providers.push("groq");
          if (env.AI) providers.push("workers-ai");
          return json({ ok: providers.length > 0, providers, store: env.STORE_DOMAIN || "static-catalogue" });
        }
        case "/api/catalogue": {
          const items = await getCatalogue(env);
          return json({ count: items.length, items });
        }
        case "/api/chat":
          if (request.method !== "POST") return json({ error: "method" }, 405);
          return await handleChat(request, env);
        case "/api/tts":
          if (request.method !== "POST") return json({ error: "method" }, 405);
          return await handleTts(request, env);
        case "/api/stt":
          if (request.method !== "POST") return json({ error: "method" }, 405);
          return await handleStt(request, env);
        default:
          return new Response("Not found", { status: 404, headers: corsHeaders() });
      }
    } catch (e) {
      return json({ error: "server_error", detail: String(e && e.message ? e.message : e) }, 500);
    }
  },
};
