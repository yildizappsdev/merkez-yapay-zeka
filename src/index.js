// MERKEZ ile Cloudflare'in yapay zekâsı arasındaki köprü. Yalnız doğru ANAHTAR ile çalışır.
// Hiçbir mesajı saklamaz ve günlüğe yazmaz.
const ORIGINS = ["https://yildizappsdev.github.io"];
const MODELS = {
  akilli: { id: "@cf/openai/gpt-oss-120b", extra: {} },
  hafif: { id: "@cf/google/gemma-4-26b-a4b-it", extra: { chat_template_kwargs: { enable_thinking: false } } },
};
const MAX_BODY = 120000;

async function same(a, b) {
  const h = async s => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

export function textOf(r) {
  if (!r) return "";
  if (typeof r.response === "string") return r.response;
  const c = r.choices && r.choices[0];
  if (c && c.message && typeof c.message.content === "string") return c.message.content;
  if (Array.isArray(r.output))
    return r.output.filter(o => o.type === "message").flatMap(o => o.content || []).map(p => p.text || "").join("");
  return "";
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
      "Access-Control-Allow-Headers": "content-type, authorization",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };
    const out = (status, body) => Response.json(body, { status, headers: { ...cors, "Cache-Control": "no-store" } });

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return out(405, { hata: "yontem" });
    if (!env.ANAHTAR || env.ANAHTAR.trim().length < 16) return out(500, { hata: "anahtar-yok" });
    const given = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!(await same(given, env.ANAHTAR.trim()))) return out(401, { hata: "anahtar" });

    const raw = await req.text();
    if (raw.length > MAX_BODY) return out(413, { hata: "uzun" });
    let b;
    try { b = JSON.parse(raw); } catch { return out(400, { hata: "bicim" }); }
    const messages = (Array.isArray(b.messages) ? b.messages : [])
      .filter(m => m && ["system", "user", "assistant"].includes(m.role) && typeof m.content === "string" && m.content)
      .map(m => ({ role: m.role, content: m.content }));
    if (!messages.some(m => m.role === "user")) return out(400, { hata: "bicim" });

    const model = Object.hasOwn(MODELS, b.model) ? MODELS[b.model] : MODELS.akilli;
    const max_tokens = Math.min(4000, Math.max(200, Number(b.max_tokens) || 2000));
    try {
      const r = await env.AI.run(model.id, { messages, max_tokens, temperature: 0.6, ...model.extra });
      const text = textOf(r).trim();
      return text ? out(200, { text }) : out(502, { hata: "bos" });
    } catch (e) {
      const m = String((e && e.message) || e);
      if (/4006|daily free allocation|neurons/i.test(m)) return out(429, { hata: "gunluk-sinir" });
      if (/3040|capacity|429/i.test(m)) return out(503, { hata: "yogun" });
      return out(502, { hata: "model" });
    }
  },
};
