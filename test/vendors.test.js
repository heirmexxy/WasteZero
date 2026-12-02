import test from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./helpers.js";
import { vendorReport } from "../src/vendors.js";

const now = Date.now(), DAY = 86400_000;
function fakeFetch(calls) {
  return async (url, init = {}) => {
    const u = new URL(url); calls.push({ url: u.pathname + u.search, init });
    const ok = (j) => new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
    if (u.pathname === "/teams/members") return ok({ teamMembers: [{ email: "a@x.test", role: "owner" }, { email: "B@x.test", role: "member" }, { email: "gone@x.test", isRemoved: true }, { email: "stranger@x.test" }] });
    if (u.pathname === "/teams/daily-usage-data") return ok({ data: [{ email: "a@x.test", isActive: true, date: now - 2 * DAY }, { email: "b@x.test", isActive: false, date: now - DAY }] });
    if (u.pathname.endsWith("/copilot/billing/seats")) return ok({ total_seats: 2, seats: [{ assignee: { login: "Ann" }, plan_type: "business", last_activity_at: new Date(now - 2 * DAY).toISOString(), created_at: "2025-01-01T00:00:00Z" }, { assignee: { login: "bob" }, plan_type: "enterprise", last_activity_at: null, created_at: "2025-01-01T00:00:00Z" }] });
    if (u.pathname === "/v1/organization/costs") return ok({ data: [{ results: [{ amount: { value: 60.5, currency: "usd" } }] }, { results: [{ amount: { value: 39.5 } }] }], has_more: false });
    if (u.pathname === "/v1/organizations/cost_report") return ok({ data: [{ results: [{ amount: "12345.6", currency: "USD" }] }], has_more: false });
    if (u.pathname === "/v1/organizations/usage_report/claude_code") return ok({ data: u.searchParams.get("starting_at") === new Date(now - DAY).toISOString().slice(0, 10) ? [{ actor: { type: "user_actor", email_address: "Dev@x.test" }, core_metrics: { num_sessions: 3 }, model_breakdown: [{ estimated_cost: { amount: 250, currency: "USD" } }] }, { actor: { type: "api_actor", api_key_name: "ci" }, core_metrics: { num_sessions: 9 } }] : [], has_more: false });
    return new Response("{}", { status: 404 });
  };
}

test("reads seats and spend from the vendors, finds idle seats, bypass spend and unknown Claude Code users", async () => {
  const s = await startApp({ CURSOR_API_BASE: "https://cursor.test", GITHUB_API_BASE: "https://gh.test", OPENAI_ADMIN_BASE: "https://oa.test/v1", ANTHROPIC_ADMIN_BASE: "https://an.test/v1" });
  const { json } = await s.admin("POST", "/admin/tenants", { name: "Acme", email: "o@acme.test" });
  const t = s.ctx.tenants.get(json.tenant.id);
  t.org = { people: [{ id: "p1", email: "a@x.test" }, { id: "p2", email: "b@x.test" }] };
  const calls = []; s.ctx.fetch = fakeFetch(calls);
  const { setVendors, syncVendors } = await import("../src/vendors.js");
  assert.throws(() => setVendors(s.ctx.config, t, { openai: { key: "sk-proj-notadmin-aaaaaaaaaaaaaaaaaaaaa" } }), /admin key/);
  setVendors(s.ctx.config, t, { cursor: { key: "cursor_key_aaaaaaaaaaaaaaaaaaaa" }, copilot: { org: "acme", token: "ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }, openai: { key: "sk-admin-aaaaaaaaaaaaaaaaaaaaaa" }, anthropic: { key: "sk-ant-admin01-aaaaaaaaaaaaaaaaaaaa" }, prices: { cursor: 32 } });
  assert.ok(!JSON.stringify(t.org.vendors).includes("sk-admin-aaaa"), "keys are stored sealed");
  await s.ctx.events.add({ tenantId: t.id, timestamp: new Date(now - DAY).toISOString(), provider: "openai", keySource: "customer", actualCostUsd: 40 });
  await syncVendors(s.ctx, t, now);
  assert.deepEqual(t.org.vendorSync.errors, {});
  assert.ok(calls.find((c) => c.url === "/teams/members").init.headers.authorization.startsWith("Basic "));
  const r = vendorReport(t, await s.ctx.events.all(), now);
  const cursor = r.tools.find((x) => x.tool === "Cursor");
  assert.equal(cursor.seats, 3); assert.equal(cursor.active30, 1); assert.equal(cursor.idleMonthlyUsd, 64);
  assert.deepEqual(cursor.unknown, ["stranger@x.test"]);
  const cop = r.tools.find((x) => x.tool === "GitHub Copilot");
  assert.equal(cop.idle.length, 1); assert.equal(cop.idleMonthlyUsd, 39);
  const oa = r.bypass.find((b) => b.provider === "OpenAI API");
  assert.equal(oa.totalUsd, 100); assert.equal(oa.throughWasteZeroUsd, 40); assert.equal(oa.outsideUsd, 60); assert.equal(oa.outsidePct, 60);
  assert.equal(r.bypass.find((b) => b.provider === "Anthropic API").totalUsd, 123.46, "cents converted to dollars");
  assert.deepEqual(r.claudeCodeOutside.map((u) => u.who), ["dev@x.test"]);
  assert.equal(r.claudeCodeOutside[0].costUsd, 2.5);
  await s.close();
});

test("a failing vendor doesn't stop the others; the demo shows the tab; the sandbox can't connect real accounts", async () => {
  const vm = await import("node:vm");
  const s = await startApp({ CURSOR_API_BASE: "https://cursor.test" });
  const { json } = await s.admin("POST", "/admin/tenants", { name: "Acme", email: "o@acme.test" });
  const t = s.ctx.tenants.get(json.tenant.id);
  const { setVendors, syncVendors } = await import("../src/vendors.js");
  setVendors(s.ctx.config, t, { cursor: { key: "cursor_key_aaaaaaaaaaaaaaaaaaaa" }, openai: { key: "sk-admin-aaaaaaaaaaaaaaaaaaaaaa" } });
  s.ctx.fetch = async (url) => (String(url).includes("cursor") ? new Response("no", { status: 401 }) : new Response(JSON.stringify({ data: [{ results: [{ amount: { value: 5 } }] }] }), { status: 200 }));
  const out = await syncVendors(s.ctx, t);
  assert.match(out.errors.cursor, /refused/); assert.equal(out.openai.spend30dUsd, 5);
  const c = (await fetch(s.base + "/demo", { redirect: "manual" })).headers.get("set-cookie").split(";")[0];
  const demo = await (await fetch(s.base + "/app/api/subscriptions", { headers: { cookie: c } })).json();
  assert.ok(demo.idleMonthlyUsd > 0 && demo.outsideUsd > 0 && demo.claudeCodeOutside.length === 2);
  const blocked = await fetch(s.base + "/app/api/subscriptions/sync", { method: "POST", headers: { cookie: c, "x-wz-ui": "1" } });
  assert.equal(blocked.status, 403);
  assert.doesNotThrow(() => new vm.Script(""));
  const js = await (await fetch(s.base + "/app/subscriptions.js")).text();
  assert.doesNotThrow(() => new vm.Script(js));
  await s.close();
});
