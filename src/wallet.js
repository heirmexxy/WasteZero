import { randomBytes } from "node:crypto";
import { JsonlLog } from "./store.js";
import { note } from "./operator.js";
import { deliverAlert } from "./guard.js";

/**
 * Prepaid wallet for AI usage served on WasteZero's own provider accounts (managed models, or
 * any request that doesn't bring its own provider key).
 *
 *   - The customer tops up by card. Each request on WasteZero's keys is deducted at cost plus the
 *     usage markup, so WasteZero never pays providers for usage it hasn't been paid for.
 *   - At $0, such requests are refused (402) until a top-up; requests with the customer's own
 *     provider key are never affected.
 *   - Optional auto top-up when the balance falls below a threshold (customer's choice).
 *   - Low-balance alert. Every top-up and adjustment is kept in an append-only ledger; usage is
 *     summarised from the event log. Wallet-paid usage is left out of month-end invoices.
 *   - Only WasteZero's admin can make manual adjustments (refunds, credits), with a reason.
 */

const r6 = (n) => Math.round(n * 1e6) / 1e6;
export const TOPUP_MIN = 10, TOPUP_MAX = 10000;

export class WalletLedger {
  constructor(file) { this.log = new JsonlLog(file); }
  async add(entry) { const e = { at: new Date().toISOString(), ...entry }; await this.log.add(e); return e; }
  async forTenant(id, limit = 100) { return (await this.log.all()).filter((e) => e.tenantId === id).slice(-limit).reverse(); }
}

export function walletOf(tenant) {
  tenant.wallet ||= { enabled: false, balanceUsd: 0, autoTopUp: { enabled: false, belowUsd: 20, amountUsd: 100 }, lowAlertUsd: 25, lastTopUpAt: null };
  tenant.wallet.autoTopUp ||= { enabled: false, belowUsd: 20, amountUsd: 100 };
  return tenant.wallet;
}

/** Will this request be paid from the wallet (no customer key of any kind)? */
export function usesWastezeroKeys(req) {
  return !req.headers["x-upstream-authorization"] && !req.headers["x-upstream-keys"] && !(req.wzStoredKeys && Object.keys(req.wzStoredKeys).length);
}

/** Before a request: refuse when the wallet is on, empty, and the request would use WasteZero's keys. */
export function walletGate(ctx, tenant, req) {
  const w = tenant.wallet;
  if (!w?.enabled || !usesWastezeroKeys(req)) return null;
  if (w.balanceUsd > 0) return null;
  return { status: 402, code: "wallet_empty", message: `Your WasteZero balance is $${Math.max(0, w.balanceUsd).toFixed(2)}. Top up in the dashboard (Wallet & models) or send your own provider key with X-Upstream-Authorization.` };
}

let lastSave = 0;
/** After a request on WasteZero's keys: deduct cost plus markup. Returns the amount, or 0. */
export function walletCharge(ctx, tenant, event) {
  const w = tenant.wallet;
  if (!w?.enabled || event.keySource !== "wastezero" || !(event.actualCostUsd > 0)) return 0;
  const amount = r6(event.actualCostUsd * (1 + (ctx.config.billing.usageMarkupPct || 0) / 100));
  const before = w.balanceUsd;
  w.balanceUsd = r6(w.balanceUsd - amount);
  event.walletUsd = amount;
  if (Date.now() - lastSave > 5000) { lastSave = Date.now(); ctx.tenants.doc.save().catch(() => {}); }
  if (before >= w.lowAlertUsd && w.balanceUsd < w.lowAlertUsd) {
    deliverAlert(ctx, tenant, `Your WasteZero balance is down to $${Math.max(0, w.balanceUsd).toFixed(2)}. ${w.autoTopUp.enabled ? "Auto top-up is on." : "Top up to keep managed models running."}`).catch(() => {});
  }
  if (w.autoTopUp.enabled && w.balanceUsd < w.autoTopUp.belowUsd && (!w.lastAutoAttemptAt || Date.now() - Date.parse(w.lastAutoAttemptAt) > 10 * 60_000)) {
    w.lastAutoAttemptAt = new Date().toISOString();
    topUp(ctx, tenant, w.autoTopUp.amountUsd, { by: "auto" }).catch((e) => ctx.log.error("auto top-up failed:", e.message));
  }
  return amount;
}

/** Charge the saved card and add the amount to the balance. */
export async function topUp(ctx, tenant, amountUsd, { by = "customer" } = {}) {
  const amount = Math.round(Number(amountUsd) * 100) / 100;
  if (!(amount >= TOPUP_MIN && amount <= TOPUP_MAX)) throw new Error(`Top-ups are between $${TOPUP_MIN} and $${TOPUP_MAX.toLocaleString()}`);
  if (!ctx.payments?.enabled) throw new Error("Card payments aren't set up on this WasteZero server yet");
  const w = walletOf(tenant);
  const id = "top_" + randomBytes(8).toString("hex");
  const result = await ctx.payments.charge(tenant, { id, totalUsd: amount, period: "wallet", purpose: "wallet", description: `WasteZero prepaid balance top-up ($${amount.toFixed(2)})` }, 1);
  if (result.status === "awaiting_card") throw new Error("Add a payment card first (Billing)");
  if (result.status === "pending") {
    await ctx.wallet.add({ tenantId: tenant.id, type: "topup_pending", amountUsd: amount, ref: id, providerRef: result.providerRef || null, by });
    return { pending: true, ref: id, amountUsd: amount };
  }
  if (result.status !== "paid") {
    await ctx.wallet.add({ tenantId: tenant.id, type: "topup_failed", amountUsd: amount, ref: id, providerRef: result.providerRef || null, by, note: result.error || result.status });
    if (by === "auto") await deliverAlert(ctx, tenant, `Auto top-up of $${amount.toFixed(2)} didn't go through (${result.error || result.status}). Check your card in Billing.`);
    throw new Error(`The card payment failed: ${result.error || result.status}`);
  }
  return credit(ctx, tenant, amount, { type: "topup", ref: id, providerRef: result.providerRef || null, by });
}

/** A top-up that was pending when charged has now cleared (or failed). Credits at most once per reference. */
export async function settlePendingTopUp(ctx, event) {
  const tenant = ctx.tenants.get(event.tenantId);
  if (!tenant || !event.ref) return null;
  const entries = (await ctx.wallet.log.all()).filter((e) => e.tenantId === tenant.id && e.ref === event.ref);
  const pending = entries.find((e) => e.type === "topup_pending");
  if (!pending || entries.some((e) => e.type === "topup" || e.type === "topup_failed")) return null;
  if (event.type === "wallet_topup_succeeded") return credit(ctx, tenant, pending.amountUsd, { type: "topup", ref: event.ref, providerRef: event.providerRef || pending.providerRef, by: pending.by });
  await ctx.wallet.add({ tenantId: tenant.id, type: "topup_failed", amountUsd: pending.amountUsd, ref: event.ref, providerRef: event.providerRef || null, by: pending.by });
  await deliverAlert(ctx, tenant, `A top-up of $${pending.amountUsd.toFixed(2)} didn't go through. Check your card in Billing.`);
  return null;
}

/** Add (or, negative, remove) balance and write the ledger. */
export async function credit(ctx, tenant, amountUsd, { type, ref = null, providerRef = null, by, note: why = null }) {
  const w = walletOf(tenant);
  w.balanceUsd = r6(w.balanceUsd + amountUsd);
  if (type === "topup") w.lastTopUpAt = new Date().toISOString();
  await ctx.tenants.doc.save();
  const entry = await ctx.wallet.add({ tenantId: tenant.id, type, amountUsd: r6(amountUsd), balanceUsd: w.balanceUsd, ref, providerRef, by, note: why });
  await note(ctx, { actor: by === "admin" ? "admin" : `customer:${tenant.id}`, action: `wallet_${type}`, tenantId: tenant.id, message: `${type} ${amountUsd >= 0 ? "+" : ""}$${amountUsd.toFixed(2)} → balance $${w.balanceUsd.toFixed(2)}${why ? ` (${why})` : ""}` });
  return entry;
}

/** Wallet view for the dashboard: balance, settings, recent ledger, usage by day. */
export async function walletView(ctx, tenant, events) {
  const w = walletOf(tenant);
  const since = Date.now() - 30 * 86400_000;
  const byDay = new Map(), byModel = new Map();
  for (const e of events) {
    if (e.tenantId !== tenant.id || !e.walletUsd || Date.parse(e.timestamp) < since) continue;
    const d = e.timestamp.slice(0, 10);
    byDay.set(d, (byDay.get(d) || 0) + e.walletUsd);
    const m = e.servedModel || e.requestedModel || "?";
    byModel.set(m, (byModel.get(m) || 0) + e.walletUsd);
  }
  const used30 = [...byDay.values()].reduce((a, b) => a + b, 0);
  return {
    enabled: w.enabled, balanceUsd: w.balanceUsd, autoTopUp: w.autoTopUp, lowAlertUsd: w.lowAlertUsd, lastTopUpAt: w.lastTopUpAt,
    used30dUsd: r6(used30), perDayUsd: r6(used30 / 30), daysLeft: used30 > 0 ? Math.floor(w.balanceUsd / (used30 / 30)) : null,
    markupPct: ctx.config.billing.usageMarkupPct || 0, cardPayments: !!ctx.payments?.enabled, hasCard: tenant.billing?.status === "card_on_file",
    ledger: await ctx.wallet.forTenant(tenant.id, 50),
    usageByDay: [...byDay.entries()].sort().map(([date, usd]) => ({ date, usd: r6(usd) })),
    usageByModel: [...byModel.entries()].map(([model, usd]) => ({ model, usd: r6(usd) })).sort((a, b) => b.usd - a.usd)
  };
}

/** wz/auto: the managed model for this feature (tag), from the customer's mapping. */
export function autoModelFor(tenant, tag, offers) {
  const map = tenant.policy?.autoModels || {};
  const pick = (tag && map[tag]) || map["*"] || "wz/balanced";
  return offers[pick] ? pick : "wz/balanced";
}

const clampUsd = (v, lo, hi) => { const n = Math.round(Number(v) * 100) / 100; return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

/** Dashboard API: /wallet (GET), /wallet/topup, /wallet/settings (POST). */
export async function handleWalletApi(ctx, req, res, tenant, api, { json, readJson }) {
  const models = () => Object.keys(ctx.config.offers).filter((k) => k.startsWith("wz/")).map((id) => ({ id, providers: ctx.config.offers[id].map((o) => `${o.provider}/${o.model}`) }));
  if (req.method === "GET" && api === "/wallet") {
    return json(res, 200, { ...(await walletView(ctx, tenant, await ctx.events.all())), models: models(), autoModels: tenant.policy.autoModels || {}, topUpMin: TOPUP_MIN, topUpMax: TOPUP_MAX });
  }
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: e.message }); }
  if (api === "/wallet/topup") {
    try {
      const r = await topUp(ctx, tenant, b.amountUsd, { by: "customer" });
      return json(res, 200, { ok: true, pending: !!r?.pending, balanceUsd: walletOf(tenant).balanceUsd });
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (api === "/wallet/settings") {
    const w = walletOf(tenant);
    if (typeof b.enabled === "boolean") w.enabled = b.enabled;
    if (b.lowAlertUsd != null) { const v = clampUsd(b.lowAlertUsd, 0, 100000); if (v == null) return json(res, 400, { error: "Low-balance alert must be between $0 and $100,000" }); w.lowAlertUsd = v; }
    if (b.autoTopUp) {
      const a = b.autoTopUp;
      if (typeof a.enabled === "boolean") w.autoTopUp.enabled = a.enabled;
      if (a.belowUsd != null) { const v = clampUsd(a.belowUsd, 0, 100000); if (v == null) return json(res, 400, { error: "Auto top-up threshold must be between $0 and $100,000" }); w.autoTopUp.belowUsd = v; }
      if (a.amountUsd != null) { const v = clampUsd(a.amountUsd, TOPUP_MIN, TOPUP_MAX); if (v == null) return json(res, 400, { error: `Auto top-up amount must be between $${TOPUP_MIN} and $${TOPUP_MAX.toLocaleString()}` }); w.autoTopUp.amountUsd = v; }
      if (w.autoTopUp.enabled && tenant.billing?.status !== "card_on_file") return json(res, 400, { error: "Add a payment card (Billing) before turning on auto top-up" });
    }
    if (b.autoModels && typeof b.autoModels === "object") {
      const clean = {};
      for (const [tag, model] of Object.entries(b.autoModels).slice(0, 50)) {
        const t = tag === "*" ? "*" : String(tag).toLowerCase().replace(/[^a-z0-9._:-]/g, "").slice(0, 64);
        if (!t || !model) continue;
        if (!ctx.config.offers[model] || !String(model).startsWith("wz/") || model === "wz/auto") return json(res, 400, { error: `Unknown managed model: ${model}` });
        clean[t] = model;
      }
      tenant.policy.autoModels = clean;
    }
    await ctx.tenants.doc.save();
    await note(ctx, { actor: `customer:${tenant.id}`, action: "wallet_settings", tenantId: tenant.id, message: `Wallet ${w.enabled ? "on" : "off"}, auto top-up ${w.autoTopUp.enabled ? `on ($${w.autoTopUp.amountUsd} below $${w.autoTopUp.belowUsd})` : "off"}` });
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { error: "Not found" });
}
