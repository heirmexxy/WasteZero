import { createHash } from "node:crypto";

/**
 * Similar-question reuse (semantic caching).
 *
 * Exact reuse only helps when a request repeats word for word. Many features (support answers,
 * FAQ bots, search answers) get the same question phrased differently. With an approved
 * "semantic" rule for a feature, WasteZero embeds the question and reuses a recent answer to a
 * question that means the same thing.
 *
 * It is deliberately strict:
 *   - only simple requests: one user question (plus an optional system prompt), no tools, no
 *     streaming, low temperature; the same model and the same system prompt;
 *   - every number, email, URL, code and quoted string in the question must match exactly, so
 *     "order 1234" never gets the answer for "order 1243";
 *   - a rule earns trust like a cheaper model does: in testing, would-be reuses are still sent to
 *     the provider and the two answers compared; it goes live only when the customer approves after
 *     enough matches. Live, a small share is still re-checked, and it pauses itself if answers drift;
 *   - nothing is kept when the company has switched off content storage, and entries live in
 *     memory only, for the cache lifetime the company set.
 */

export const EMBED_MODEL = "text-embedding-3-small";
const EMBED_USD_PER_MTOK = 0.02;
export const DEFAULT_THRESHOLD = 0.93;   // question similarity needed for reuse
export const ANSWER_MATCH = 0.9;         // answer similarity that counts as "the same answer"
export const AUDIT_RATE = 0.05;

const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) && c.every((p) => p?.type === "text") ? c.map((p) => p.text).join("\n") : null);

/** The question, if this request is simple enough to reuse an answer for; otherwise null. */
export function questionOf(body) {
  if (!body || body.stream || body.tools?.length || body.functions?.length || (body.n && body.n > 1)) return null;
  if (body.temperature != null && body.temperature > 0.5) return null;
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const users = msgs.filter((m) => m.role === "user");
  const others = msgs.filter((m) => m.role !== "user" && m.role !== "system" && m.role !== "developer");
  if (users.length !== 1 || others.length) return null;
  const q = textOf(users[0].content);
  if (!q || q.length < 8 || q.length > 6000) return null;
  const system = msgs.filter((m) => m.role === "system" || m.role === "developer").map((m) => textOf(m.content) ?? "\u0000").join("\n");
  return { question: q, systemHash: createHash("sha256").update(system).digest("hex").slice(0, 16) };
}

/** Exact-match details that must be identical for two questions to share an answer. */
export function guardOf(q) {
  const found = q.match(/https?:\/\/\S+|[\w.+-]+@[\w-]+\.[\w.-]+|"[^"]{1,80}"|'[^']{2,80}'|`[^`]{1,80}`|\b[A-Z]{2,}[-_]?\d[\w-]*\b|\d+(?:[.,:/-]\d+)*/g) || [];
  return [...new Set(found.map((x) => x.toLowerCase()))].sort().join("|");
}

export const cosine = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return x && y ? d / Math.sqrt(x * y) : 0; };

export class SemanticCache {
  constructor({ maxPerBucket = 2000, maxBuckets = 2000, now = () => Date.now() } = {}) {
    this.buckets = new Map(); this.maxPer = maxPerBucket; this.maxBuckets = maxBuckets; this.now = now;
  }
  key(tenantId, model, tag, systemHash) { return `${tenantId}|${model}|${tag || ""}|${systemHash}`; }
  lookup(key, vec, guard, ttlSec) {
    const b = this.buckets.get(key);
    if (!b) return null;
    const cut = this.now() - ttlSec * 1000;
    let best = null;
    for (let i = b.length - 1; i >= 0; i--) {
      const e = b[i];
      if (e.at < cut) { b.splice(0, i + 1); break; }   // older entries are all expired
      if (e.guard !== guard) continue;
      const sim = cosine(vec, e.vec);
      if (!best || sim > best.sim) best = { entry: e, sim };
    }
    return best;
  }
  store(key, entry) {
    let b = this.buckets.get(key);
    if (!b) { b = []; this.buckets.set(key, b); while (this.buckets.size > this.maxBuckets) this.buckets.delete(this.buckets.keys().next().value); }
    b.push({ ...entry, at: this.now() });
    if (b.length > this.maxPer) b.splice(0, b.length - this.maxPer);
  }
  clearTenant(tenantId) { for (const k of this.buckets.keys()) if (k.startsWith(tenantId + "|")) this.buckets.delete(k); }
}

/** Embed texts with WasteZero's OpenAI key. Returns { vecs, costUsd } or null when unavailable. */
export async function embed(ctx, texts) {
  const p = ctx.config.providers.openai;
  if (!p?.serverKey) return null;
  const r = await ctx.fetch(`${p.openaiBaseUrl || p.baseUrl}/embeddings`, { method: "POST", signal: AbortSignal.timeout(8000),
    headers: { authorization: `Bearer ${p.serverKey}`, "content-type": "application/json" }, body: JSON.stringify({ model: EMBED_MODEL, input: texts }) });
  if (!r.ok) throw new Error(`embedding failed (HTTP ${r.status})`);
  const d = await r.json();
  const vecs = (d.data || []).sort((a, b) => a.index - b.index).map((x) => x.embedding);
  if (vecs.length !== texts.length) throw new Error("embedding returned the wrong number of vectors");
  const tokens = d.usage?.prompt_tokens ?? Math.ceil(texts.join(" ").length / 4);
  return { vecs, costUsd: (tokens / 1e6) * EMBED_USD_PER_MTOK };
}

export const answerOf = (data) => { const c = data?.choices?.[0]?.message?.content; return typeof c === "string" ? c : null; };
