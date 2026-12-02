/**
 * Built-in list prices, USD per million tokens (input, cached input, output), for common models.
 * They are public list prices as last checked; providers change them, so MODEL_RATES_JSON in the
 * server settings overrides any of them (and adds others). PRICES_AS_OF is shown in the console.
 * Set BUILTIN_RATES=false to use only MODEL_RATES_JSON.
 */
export const PRICES_AS_OF = "2026-06";
export const DEFAULT_RATES = {
  "gpt-4o": { input: 2.5, cachedInput: 1.25, output: 10 },
  "gpt-4o-mini": { input: 0.15, cachedInput: 0.075, output: 0.6 },
  "gpt-4.1": { input: 2, cachedInput: 0.5, output: 8 },
  "gpt-4.1-mini": { input: 0.4, cachedInput: 0.1, output: 1.6 },
  "gpt-4.1-nano": { input: 0.1, cachedInput: 0.025, output: 0.4 },
  "gpt-5": { input: 1.25, cachedInput: 0.125, output: 10 },
  "gpt-5-mini": { input: 0.25, cachedInput: 0.025, output: 2 },
  "gpt-5-nano": { input: 0.05, cachedInput: 0.005, output: 0.4 },
  "o3": { input: 2, cachedInput: 0.5, output: 8 },
  "o4-mini": { input: 1.1, cachedInput: 0.275, output: 4.4 },
  "claude-opus-4-1": { input: 15, output: 75 },
  "claude-opus-4-5": { input: 5, output: 25 },
  "claude-sonnet-4-5": { input: 3, output: 15 },
  "claude-sonnet-4": { input: 3, output: 15 },
  "claude-haiku-4-5": { input: 1, output: 5 },
  "claude-3-5-haiku": { input: 0.8, output: 4 },
  "gemini-2.5-pro": { input: 1.25, cachedInput: 0.31, output: 10 },
  "gemini-2.5-flash": { input: 0.3, cachedInput: 0.075, output: 2.5 },
  "gemini-2.5-flash-lite": { input: 0.1, cachedInput: 0.025, output: 0.4 },
  "deepseek-chat": { input: 0.28, cachedInput: 0.028, output: 0.42 },
  "deepseek-reasoner": { input: 0.28, cachedInput: 0.028, output: 0.42 },
  "kimi-k2": { input: 0.6, cachedInput: 0.15, output: 2.5 },
  "anthropic/claude-sonnet-4.5": { input: 3, output: 15 },
  "anthropic/claude-haiku-4.5": { input: 1, output: 5 },
  "openai/gpt-4o-mini": { input: 0.15, output: 0.6 }
};

// Providers answer with dated snapshot names ("gpt-4o-mini-2024-07-18", "claude-sonnet-4-5-20250929")
// even when the caller asked for the short name. Only accept a date/version suffix so that "gpt-4o"
// prices can never be applied to "gpt-4o-mini".
const SNAPSHOT_SUFFIX = /^-(\d{4}-\d{2}-\d{2}|\d{8}|\d{4})$/;

export function resolveRate(model, rates) {
  if (!model || !rates) return null;
  if (rates[model]) return { key: model, rate: rates[model] };
  for (const key of Object.keys(rates)) {
    if (model.startsWith(key) && SNAPSHOT_SUFFIX.test(model.slice(key.length))) return { key, rate: rates[key] };
  }
  return null;
}

/**
 * Token counts from a provider's usage object, in one common shape:
 *   prompt     : all input tokens, including cached reads and cache writes
 *   cached     : input tokens read from the provider's prompt cache
 *   cacheWrite : input tokens written to the cache (Anthropic charges extra for these)
 *   completion : output tokens
 */
export function tokensFromUsage(usage, format = "openai") {
  const n = (v) => Math.max(0, Number(v) || 0);
  if (format === "anthropic") {
    const cached = n(usage?.cache_read_input_tokens);
    const cacheWrite = n(usage?.cache_creation_input_tokens);
    return { prompt: n(usage?.input_tokens) + cached + cacheWrite, cached, cacheWrite, completion: n(usage?.output_tokens) };
  }
  const prompt = n(usage?.prompt_tokens);
  const cached = Math.min(prompt, n(usage?.prompt_tokens_details?.cached_tokens));
  return { prompt, cached, cacheWrite: 0, completion: n(usage?.completion_tokens) };
}

/**
 * USD cost of the given token counts at `model`'s configured rate, or null when unpriced.
 * `defaults` are the provider's cache multipliers, used when the model's rate doesn't state them.
 */
export function costForTokens(model, { prompt = 0, cached = 0, cacheWrite = 0, completion = 0 }, rates, defaults = {}) {
  const found = resolveRate(model, rates);
  if (!found) return null;
  const { rate } = found;
  const readRate = rate.cachedInput ?? (defaults.cacheRead != null ? rate.input * defaults.cacheRead : rate.input);
  const writeRate = rate.cacheWriteInput ?? (defaults.cacheWrite != null ? rate.input * defaults.cacheWrite : rate.input);
  const plain = Math.max(0, prompt - cached - cacheWrite);
  const cost = (plain * rate.input + cached * readRate + cacheWrite * writeRate + completion * rate.output) / 1_000_000;
  return Number(cost.toFixed(10));
}

export const estimateCost = (model, usage, rates, format = "openai", defaults = {}) =>
  costForTokens(model, tokensFromUsage(usage, format), rates, defaults);
