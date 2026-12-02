import test from "node:test";
import assert from "node:assert/strict";
import { startMockProvider, startApp, waitFor, ask } from "./helpers.js";

let provider;
test.before(async () => { provider = await startMockProvider(); });
test.after(async () => { await provider.close(); });

async function setup(env = {}) {
  const s = await startApp({ OPENAI_BASE_URL: provider.url, OPENAI_EU_BASE_URL: provider.url, ...env });
  const { json } = await s.admin("POST", "/admin/tenants", { name: "Acme", email: "o@acme.test" });
  const set = (residency) => s.admin("PATCH", `/admin/tenants/${json.tenant.id}`, { policy: { residency } });
  return { ...s, key: json.apiKey, id: json.tenant.id, set };
}

test("EU residency moves OpenAI calls to the EU endpoint and refuses providers outside the region", async () => {
  const s = await setup({ OPENAI_EU_API_KEY: "sk-eu-test" });
  assert.equal((await s.set({ region: "eu" })).status, 200);
  const r = await s.chat(s.key, ask("eu1"));
  assert.equal(r.status, 200, r.text);
  await waitFor(async () => (await s.ctx.events.all()).some((e) => e.residency === "eu"));
  const e = (await s.ctx.events.all()).find((x) => x.residency === "eu");
  assert.equal(e.provider, "openai-eu");
  const claude = await s.chat(s.key, { ...ask("eu2"), model: "claude-sonnet-4-5" });
  assert.equal(claude.status, 403); assert.equal(claude.json.error.code, "residency_blocked");
  const ds = await s.chat(s.key, { ...ask("eu3"), model: "deepseek-chat" });
  assert.equal(ds.status, 403);
  // Managed models only use in-region providers; none behind wz/fast is in the EU here.
  const managed = await s.chat(s.key, { ...ask("eu4"), model: "wz/fast" });
  assert.equal(managed.status, 403); assert.equal(managed.json.error.code, "no_allowed_provider");
  assert.equal((await s.set({ region: "mars" })).status, 400);
  await s.close();
});

test("any region by default; no-content-storage turns off answer reuse and deferred jobs", async () => {
  const s = await setup();
  assert.equal((await s.chat(s.key, { ...ask("a"), model: "deepseek-chat" }, { "x-upstream-authorization": "sk-x" })).status !== 403, true);
  assert.equal((await s.set({ noContentStorage: true })).status, 200);
  const d = await s.call("POST", "/v1/deferred/chat/completions", { key: s.key, body: ask("d1") });
  assert.equal(d.status, 403); assert.match(d.json.error.message, /content storage/);
  const t = s.ctx.tenants.get(s.id);
  assert.equal(t.policy.residency.noContentStorage, true); assert.equal(t.policy.residency.region, "any");
  await s.close();
});
