# Electroholic — AI Assistant (free stack)

A store-scoped AI chat assistant for **الكتراهولك / Electroholic** (Shuwaikh Industrial, Kuwait),
running on one Cloudflare Worker on the free plan. No card, no paid API, no sleeping.

- Live: https://electroholic-bot.electroholic-kw.workers.dev
- Widget script: `https://electroholic-bot.electroholic-kw.workers.dev/widget.js`
- Health: `https://electroholic-bot.electroholic-kw.workers.dev/api/health`

## What it is

| Part | What it uses | Free limit |
| --- | --- | --- |
| Host | Cloudflare Worker (free plan) | 100,000 requests/day, no cold start, always awake |
| Brain (fast) | Groq `openai/gpt-oss-120b` | ~10 req/min, 100 req/day, ~0.6 s replies |
| Brain (fallback / volume) | Gemini `gemini-3.6-flash` | free tier, ~250 req/day |
| Brain (last resort) | Workers AI `@cf/openai/gpt-oss-120b` | 10,000 neurons/day |
| Voice out | Groq Orpheus Arabic (Saudi/Gulf voice "lulwa"), ~1.3 s | 100 req/day |
| Voice out fallback | Gemini TTS (`gemini-2.5-flash-preview-tts`) | free tier |
| Voice in | Groq `whisper-large-v3-turbo`, Arabic | 100 req/day |
| Catalogue cache | Workers KV | 100,000 reads/day |
| Last-resort voice | the visitor's own browser speech synthesis | free |

Provider order for text: **Groq → Gemini → Workers AI**. The reply streams, so the first
words land in about a second. Rate limits: 40 messages/hour per IP, 400 messages/day globally,
120 voice replies/day per IP — one visitor cannot burn the day's quota.

## Endpoints

| Route | Method | Purpose |
| --- | --- | --- |
| `/widget.js` | GET | the embeddable chat widget (no iframe, no external assets) |
| `/api/chat` | POST | `{messages:[{role,content}], stream?:bool}` → SSE tokens (`data: {"t":"..."}`) or `{reply,provider}` |
| `/api/tts` | POST | `{text}` → `audio/wav` (204 when the free voice budget is gone) |
| `/api/stt` | POST | multipart `audio` file → `{text}` |
| `/api/health` | GET | which providers are wired |
| `/api/catalogue` | GET | the product list the bot is using |
| `/` | GET | test page with the widget |

## Embed in Shopify

Paste in the theme (a Custom Liquid block, `layout/theme.liquid` before `</body>`, or the
chatbot section):

```html
<script src="https://electroholic-bot.electroholic-kw.workers.dev/widget.js" defer></script>
```

Optional attributes: `data-brand="الكتراهولك"`, `data-greeting="..."`.

The bubble sits bottom-right and is labelled **AI Assistant**. It renders in the page's own
DOM (no iframe, no external CSS/fonts), which is what makes it open reliably inside
Instagram's in-app browser.

## Catalogue

Out of the box the bot uses the product families in `src/kb.js`. To make it read the live
store instead, set `STORE_DOMAIN` in `wrangler.toml` (for example `al-asayeel.myshopify.com`)
and redeploy: the Worker then pulls `/products.json`, caches it in KV for 6 hours, and answers
from real titles, prices and product links.

## What it knows

- Products and fittings: pickup drawer systems and aluminium floors, campers, caravans, roof
  tents, roof racks, the magnetic folding table, storage boxes, jerry cans, fridge slides,
  EHK lighting, full overlanding builds, camping gear.
- Location (Shuwaikh Industrial, Kuwait) and the map link, phone/WhatsApp 94198912,
  Instagram @electroholic_kw.
- Payment: KNET, Visa, Mastercard, 0% instalments with Boubyan Bank.
- Delivery and fitting inside Kuwait, and that quotes are issued by phone/WhatsApp.

## What it refuses

- Prices, specs, stock and fitting dates it was not given: it says the price depends on the
  vehicle and details and sends the customer to 94198912. It never invents a number.
- Anything off-topic (code, medicine, law, politics, homework, maths): one polite line that it
  is the store's assistant, then back to store topics.
- It never asks for card numbers, civil IDs or passwords, and never promises discounts.

## Deploy

```bash
npm i -D wrangler
npx wrangler deploy                      # with CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID set
npx wrangler secret put GROQ_KEY
npx wrangler secret put GEMINI_KEY
```

`wrangler.toml` holds the KV binding (`BOT_KV`), the Workers AI binding (`AI`) and the vars
(brand name, phone, rate limits, `STORE_DOMAIN`).
