// Free-tier model chains: Groq / Gemini / Workers AI for text,
// Gemini TTS + Groq Orpheus for voice, Groq Whisper for speech-to-text.

const GROQ_BASE = "https://api.groq.com/openai/v1";
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

export const MODELS = {
  groq: "openai/gpt-oss-120b",
  gemini: "gemini-3.6-flash",
  geminiAlt: "gemini-3.7-flash",
  workersai: "@cf/openai/gpt-oss-120b",
  ttsGemini: "gemini-2.5-flash-preview-tts",
  ttsGroq: "canopylabs/orpheus-arabic-saudi",
  sttGroq: "whisper-large-v3-turbo",
};

function timeoutSignal(ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, clear: () => clearTimeout(t) };
}

// ---------- SSE helpers ----------

async function* sseLines(resp) {
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line.startsWith("data:")) yield line.slice(5).trim();
    }
  }
  if (buf.trim().startsWith("data:")) yield buf.trim().slice(5).trim();
}

// ---------- text providers ----------

async function* geminiStream(env, messages, opts) {
  const sys = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
  const model = opts.geminiModel || MODELS.gemini;
  const { signal, clear } = timeoutSignal(opts.connectTimeout || 4000);
  let resp;
  try {
    resp = await fetch(`${GEMINI_BASE}/models/${model}:streamGenerateContent?alt=sse`, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
      body: JSON.stringify({
        contents,
        systemInstruction: sys ? { parts: [{ text: sys }] } : undefined,
        generationConfig: {
          temperature: opts.temperature ?? 0.6,
          maxOutputTokens: opts.maxTokens ?? 320,
          topP: 0.9,
        },
      }),
    });
  } finally {
    clear();
  }
  if (!resp.ok) throw new Error(`gemini ${resp.status}: ${(await resp.text()).slice(0, 160)}`);
  let got = false;
  for await (const data of sseLines(resp)) {
    if (!data || data === "[DONE]") continue;
    let j;
    try { j = JSON.parse(data); } catch { continue; }
    const parts = j?.candidates?.[0]?.content?.parts || [];
    for (const p of parts) {
      if (p.text) { got = true; yield p.text; }
    }
  }
  if (!got) throw new Error("gemini: empty stream");
}

async function* groqStream(env, messages, opts) {
  const { signal, clear } = timeoutSignal(opts.connectTimeout || 5000);
  let resp;
  try {
    resp = await fetch(`${GROQ_BASE}/chat/completions`, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${env.GROQ_KEY}` },
      body: JSON.stringify({
        model: opts.groqModel || MODELS.groq,
        messages,
        stream: true,
        temperature: opts.temperature ?? 0.6,
        max_tokens: opts.maxTokens ?? 320,
        top_p: 0.9,
      }),
    });
  } finally {
    clear();
  }
  if (!resp.ok) throw new Error(`groq ${resp.status}: ${(await resp.text()).slice(0, 160)}`);
  let got = false;
  for await (const data of sseLines(resp)) {
    if (!data || data === "[DONE]") continue;
    let j;
    try { j = JSON.parse(data); } catch { continue; }
    const t = j?.choices?.[0]?.delta?.content;
    if (t) { got = true; yield t; }
  }
  if (!got) throw new Error("groq: empty stream");
}

async function* workersAiStream(env, messages, opts) {
  if (!env.AI) throw new Error("workers ai: no binding");
  const out = await env.AI.run(opts.workersModel || MODELS.workersai, {
    messages,
    max_tokens: opts.maxTokens ?? 320,
    temperature: opts.temperature ?? 0.6,
  });
  const text = out?.response || out?.choices?.[0]?.message?.content || "";
  if (!text) throw new Error("workers ai: empty");
  yield text;
}

// Groq answers first because it comes back in well under a second, which is the
// feel the store needs. Gemini is the quality/volume fallback once Groq's 100-a-day
// free budget is gone, then Workers AI. The long/spec question still gets a bigger
// token budget so the answer is complete.
export function providerOrder() {
  return ["groq", "gemini", "workersai"];
}

export function isHardQuestion(text) {
  const t = (text || "").trim();
  return t.length > 180 || /عرض سعر|عرض السعر|مواصفات|تفاصيل|مقارنة|تنصحني|اقترح|باقة|تجهيز كامل|quote|spec|compare|package/i.test(t);
}

const RUNNERS = {
  gemini: geminiStream,
  groq: groqStream,
  workersai: workersAiStream,
};

// Yields {provider, text} chunks. Falls through providers until one produces text.
export async function* chat(env, messages, opts = {}) {
  const order = opts.order || providerOrder(messages.filter((m) => m.role === "user").pop()?.content);
  const errors = [];
  for (const name of order) {
    const runner = RUNNERS[name];
    if (!runner) continue;
    if (name === "gemini" && !env.GEMINI_KEY) { errors.push("gemini: no key"); continue; }
    if (name === "groq" && !env.GROQ_KEY) { errors.push("groq: no key"); continue; }
    let started = false;
    try {
      for await (const text of runner(env, messages, opts)) {
        if (!started) { started = true; yield { provider: name, first: true, text }; }
        else yield { provider: name, first: false, text };
      }
      if (started) return;
      errors.push(`${name}: no output`);
    } catch (e) {
      errors.push(`${name}: ${e && e.message ? e.message : e}`);
      if (started) return; // already streaming to the visitor; do not restart elsewhere
      if (name === "gemini" && opts.geminiAltTried !== true) {
        // one retry on the newer flash build before dropping to the next provider
        try {
          opts.geminiAltTried = true;
          let s2 = false;
          for await (const text of geminiStream(env, messages, { ...opts, geminiModel: MODELS.geminiAlt })) {
            s2 = true;
            yield { provider: "gemini-alt", first: !s2 ? true : false, text };
          }
          if (s2) return;
        } catch (e2) {
          errors.push(`gemini-alt: ${e2 && e2.message ? e2.message : e2}`);
        }
      }
    }
  }
  const err = new Error("all providers failed: " + errors.join(" | "));
  err.providerErrors = errors;
  throw err;
}

// ---------- voice ----------

function pcmToWav(pcmBytes, sampleRate = 24000, channels = 1, bits = 16) {
  const header = new ArrayBuffer(44);
  const v = new DataView(header);
  const byteRate = (sampleRate * channels * bits) / 8;
  const write = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  write(0, "RIFF");
  v.setUint32(4, 36 + pcmBytes.byteLength, true);
  write(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, byteRate, true);
  v.setUint16(32, (channels * bits) / 8, true);
  v.setUint16(34, bits, true);
  write(36, "data");
  v.setUint32(40, pcmBytes.byteLength, true);
  const out = new Uint8Array(44 + pcmBytes.byteLength);
  out.set(new Uint8Array(header), 0);
  out.set(pcmBytes, 44);
  return out;
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function ttsGemini(env, text, voice) {
  const { signal, clear } = timeoutSignal(12000);
  let resp;
  try {
    resp = await fetch(`${GEMINI_BASE}/models/${MODELS.ttsGemini}:generateContent`, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice || "Kore" } } },
        },
      }),
    });
  } finally { clear(); }
  if (!resp.ok) throw new Error(`gemini tts ${resp.status}`);
  const j = await resp.json();
  const part = j?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
  if (!part) throw new Error("gemini tts: no audio");
  const rate = Number((part.inlineData.mimeType.match(/rate=(\d+)/) || [])[1] || 24000);
  return pcmToWav(b64ToBytes(part.inlineData.data), rate);
}

async function ttsGroq(env, text) {
  const { signal, clear } = timeoutSignal(12000);
  let resp;
  try {
    resp = await fetch(`${GROQ_BASE}/audio/speech`, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${env.GROQ_KEY}` },
      body: JSON.stringify({ model: MODELS.ttsGroq, input: text, voice: "lulwa", response_format: "wav" }),
    });
  } finally { clear(); }
  if (!resp.ok) throw new Error(`groq tts ${resp.status}`);
  return new Uint8Array(await resp.arrayBuffer());
}

export async function synthesize(env, text) {
  const clean = String(text || "").replace(/[*_#`>]/g, "").slice(0, 400).trim();
  if (!clean) throw new Error("tts: empty text");
  const errors = [];
  // Groq's Orpheus Gulf voice answers in ~1.5s; Gemini TTS is the natural-voice
  // fallback when the Groq daily voice budget is gone (~10s, so never first).
  if (env.GROQ_KEY) {
    try { return { audio: await ttsGroq(env, clean), provider: "groq-orpheus" }; }
    catch (e) { errors.push(`groq: ${e.message}`); }
  }
  if (env.GEMINI_KEY) {
    try { return { audio: await ttsGemini(env, clean, env.TTS_VOICE), provider: "gemini" }; }
    catch (e) { errors.push(`gemini: ${e.message}`); }
  }
  const err = new Error("tts failed: " + errors.join(" | "));
  err.providerErrors = errors;
  throw err;
}

export async function transcribe(env, audioBuffer, contentType, language = "ar") {
  const form = new FormData();
  const ext = (contentType || "").includes("mp4") ? "mp4" : (contentType || "").includes("wav") ? "wav" : "webm";
  form.append("file", new Blob([audioBuffer], { type: contentType || "audio/webm" }), `audio.${ext}`);
  form.append("model", MODELS.sttGroq);
  form.append("language", language);
  form.append("response_format", "json");
  form.append("temperature", "0");
  const { signal, clear } = timeoutSignal(20000);
  let resp;
  try {
    resp = await fetch(`${GROQ_BASE}/audio/transcriptions`, {
      method: "POST",
      signal,
      headers: { authorization: `Bearer ${env.GROQ_KEY}` },
      body: form,
    });
  } finally { clear(); }
  if (!resp.ok) throw new Error(`stt ${resp.status}: ${(await resp.text()).slice(0, 160)}`);
  const j = await resp.json();
  return (j.text || "").trim();
}
