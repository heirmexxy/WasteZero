import test from "node:test";
import assert from "node:assert/strict";
import { startMockProvider, startApp, waitFor, ask } from "./helpers.js";
import { computeInvoice } from "../src/billing.js";
import { autoModelFor, settlePendingTopUp } from "../src/wallet.js";

let provider;
test.before(async () => { provider = await startMockProvider(); });
test.after(async () => { await provider.close(); });

async function customer(env = {}) {
  const s = await startApp({ OPENAI_BASE_URL: provider.url, PUBLIC_BASE_URL: "http://wz.test", USAGE_MARKUP_PCT: "10", ...env });
  const { json } = await s.admin("POST", "/admin/tenants", { name: "Acme", email: "owner@acme.test" });
  const charges = [], pay = { next: null };
  s.ctx.payments = { enabled: true, charge: async (t, inv) => { charges.push(inv); return pay.next || { status: "paid", providerRef: "ref_" + inv.id }; } };
  const r0 = await fetch(s.base + "/signin/key", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "apiKey=" + json.apiKey });
  const cookie = r0.headers.get("set-cookie").split(";")[0];
  const dash = async (method, p, body) => {
    const r = await fetch(s.base + "/app/api" + p, { method, headers: { cookie, "content-type": "application/json", "x-wz-ui": "1" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const tenant = () => s.ctx.tenants.get(json.tenant.id);
  return { ...s, key: json.apiKey, tenantId: json.tenant.id, charges, pay, dash, tenant };
}

test("wallet: top-up, per-request deduction with markup, 402 when empty, own key unaffected, never invoiced twice", async () => {
  const s = await customer();
  s.pay.next = { status: "awaiting_card" };
  assert.match((await s.dash("POST", "/wallet/topup", { amountUsd: 50 })).json.error, /payment card/, "fails without a card");
  s.pay.next = null;
  await s.ctx.tenants.setBilling(s.tenantId, { authorizationCode: "AUTH_x" });
  assert.equal((await s.dash("POST", "/wallet/topup", { amountUsd: 5 })).status, 400, "below minimum");
  const top = await s.dash("POST", "/wallet/topup", { amountUsd: 10 });
  assert.equal(top.status, 200); assert.equal(top.json.balanceUsd, 10);
  assert.equal(s.charges[0].purpose, "wallet"); assert.match(s.charges[0].description, /prepaid balance/);
  assert.equal((await s.dash("POST", "/wallet/settings", { enabled: true })).status, 200);

  const r = await s.chat(s.key, ask("w1"));
  assert.equal(r.status, 200, r.text);
  await waitFor(async () => (await s.ctx.events.all()).some((e) => e.walletUsd));
  const e = (await s.ctx.events.all()).find((x) => x.walletUsd);
  assert.equal(e.keySource, "wastezero");
  assert.ok(Math.abs(e.walletUsd - e.actualCostUsd * 1.1) < 1e-6, "cost plus 10% markup");
  assert.ok(Math.abs(s.tenant().wallet.balanceUsd - (10 - e.walletUsd)) < 1e-6);

  // Own provider key: not charged and never blocked.
  s.tenant().wallet.balanceUsd = 0;
  const own = await s.chat(s.key, ask("w2"), { "x-upstream-authorization": "sk-customer" });
  assert.equal(own.status, 200);
  const empty = await s.chat(s.key, ask("w3"));
  assert.equal(empty.status, 402); assert.equal(empty.json.error.code, "wallet_empty");

  // The month-end invoice leaves wallet-paid usage out.
  const inv = computeInvoice({ events: await s.ctx.events.all(), tenant: s.tenant(), period: new Date().toISOString().slice(0, 7), usage: { billUsage: true, usageMarkupPct: 10 } });
  assert.equal(inv.usageUsd, 0);

  const view = await s.dash("GET", "/wallet");
  assert.equal(view.json.ledger[0].type, "topup"); assert.ok(view.json.used30dUsd > 0);
  assert.ok(view.json.models.some((m) => m.id === "wz/fast"));
  await s.close();
});

test("wallet: auto top-up below the threshold; pending top-ups settle once; admin adjustments need a reason", async () => {
  const s = await customer();
  await s.ctx.tenants.setBilling(s.tenantId, { authorizationCode: "AUTH_x" });
  assert.equal((await s.dash("POST", "/wallet/settings", { enabled: true, autoTopUp: { enabled: true, belowUsd: 5, amountUsd: 25 } })).status, 200);
  s.tenant().wallet.balanceUsd = 0.0001;
  await s.chat(s.key, ask("a1"));
  const a1 = await s.chat(s.key, ask("a1b"));
  await waitFor(() => s.tenant().wallet.balanceUsd > 20).catch(() => assert.fail(JSON.stringify({ a1: a1.status, w: s.tenant().wallet, charges: s.charges.length })));
  assert.equal(s.charges.at(-1).totalUsd, 25);

  s.pay.next = { status: "pending", providerRef: "p1" };
  const p = await s.dash("POST", "/wallet/topup", { amountUsd: 40 });
  assert.equal(p.json.pending, true);
  const before = s.tenant().wallet.balanceUsd;
  const ref = s.charges.at(-1).id;
  await settlePendingTopUp(s.ctx, { type: "wallet_topup_succeeded", tenantId: s.tenantId, ref });
  await settlePendingTopUp(s.ctx, { type: "wallet_topup_succeeded", tenantId: s.tenantId, ref });
  assert.ok(Math.abs(s.tenant().wallet.balanceUsd - (before + 40)) < 1e-6, "credited exactly once");

  assert.equal((await s.admin("POST", `/admin/tenants/${s.tenantId}/wallet`, { amountUsd: 5 })).status, 400);
  const adj = await s.admin("POST", `/admin/tenants/${s.tenantId}/wallet`, { amountUsd: -5, reason: "goodwill correction" });
  assert.equal(adj.status, 200); assert.equal(adj.json.entry.type, "adjustment");
  assert.equal((await s.dash("POST", "/wallet/topup", { amountUsd: 20000 })).status, 400, "above maximum");
  await s.close();
});

test("wz/auto maps a feature tag to a managed model; unknown models are refused", async () => {
  const offers = { "wz/fast": [1], "wz/balanced": [1], "wz/best": [1] };
  const t = { policy: { autoModels: { "*": "wz/fast", "contract-review": "wz/best" } } };
  assert.equal(autoModelFor(t, "contract-review", offers), "wz/best");
  assert.equal(autoModelFor(t, "other", offers), "wz/fast");
  assert.equal(autoModelFor({ policy: {} }, null, offers), "wz/balanced");
  const s = await customer();
  assert.equal((await s.dash("POST", "/wallet/settings", { autoModels: { x: "gpt-4o" } })).status, 400);
  assert.equal((await s.dash("POST", "/wallet/settings", { autoModels: { "*": "wz/fast", Search: "wz/best" } })).status, 200);
  assert.deepEqual(s.tenant().policy.autoModels, { "*": "wz/fast", search: "wz/best" });
  const r = await s.chat(s.key, { ...ask("auto1"), model: "wz/auto" }, { "x-wastezero-tag": "search" });
  assert.equal(r.status, 200, r.text);
  await waitFor(async () => (await s.ctx.events.all()).some((e) => e.autoFrom));
  assert.equal((await s.ctx.events.all()).find((e) => e.autoFrom).requestedModel, "wz/best");
  await s.close();
});

test("the demo shows a wallet and the dashboard script is valid", async () => {
  const vm = await import("node:vm");
  const s = await customer();
  const c = (await fetch(s.base + "/demo", { redirect: "manual" })).headers.get("set-cookie").split(";")[0];
  const w = await (await fetch(s.base + "/app/api/wallet", { headers: { cookie: c } })).json();
  assert.ok(w.balanceUsd > 0 && w.used30dUsd > 0 && w.ledger.length);
  const js = await (await fetch(s.base + "/app/wallet.js")).text();
  assert.doesNotThrow(() => new vm.Script(js));
  await s.close();
});
