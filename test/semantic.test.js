import test from "node:test";
import assert from "node:assert/strict";
import { startMockProvider, startApp, waitFor } from "./helpers.js";
import { questionOf, guardOf, SemanticCache, cosine } from "../src/semantic.js";

test("only simple requests qualify, and numbers, emails and codes must match exactly", () => {
  assert.ok(questionOf({ messages: [{ role: "system", content: "Be brief" }, { role: "user", content: "How do I reset my password?" }] }));
  assert.equal(questionOf({ stream: true, messages: [{ role: "user", content: "How do I reset my password?" }] }), null);
  assert.equal(questionOf({ tools: [{}], messages: [{ role: "user", content: "How do I reset my password?" }] }), null);
  assert.equal(questionOf({ temperature: 0.9, messages: [{ role: "user", content: "How do I reset my password?" }] }), null);
  assert.equal(questionOf({ messages: [{ role: "user", content: "hi there you" }, { role: "assistant", content: "x" }, { role: "user", content: "and then?" }] }), null);
  assert.notEqual(guardOf("Where is order 1234?"), guardOf("Where is order 1243?"));
  assert.equal(guardOf("Where's my order 1234?"), guardOf("Order 1234: where is it?"));
  assert.notEqual(guardOf("email a@x.test"), guardOf("email b@x.test"));
  assert.notEqual(guardOf("Error ERR-501 on login"), guardOf("Error ERR-502 on login"));
  const c = new SemanticCache({ now: () => 1000 });
  c.store("k", { vec: [1, 0], guard: "", data: { a: 1 }, answerVec: [1, 0] });
  assert.equal(c.lookup("k", [0.99, 0.1], "", 60).entry.data.a, 1);
  assert.equal(c.lookup("k", [0.99, 0.1], "1234", 60), null, "different exact details never match");
  assert.ok(cosine([1, 0], [0, 1]) === 0);
});

// Embeddings: a tiny fake that maps known phrasings to the same direction.
const TOPICS = [/reset.*password|password.*reset|forgot.*password/i, /refund/i, /cancel/i];
const vecFor = (t) => TOPICS.map((re) => (re.test(t) ? 1 : 0)).concat([0.05]);

test("testing first, then live reuse after approval; answers are compared; nothing reused across different details", async () => {
  const provider = await startMockProvider();
  const s = await startApp({ OPENAI_BASE_URL: provider.url, OPENAI_API_KEY: "sk-server-test", MIN_SAMPLES: "3" });
  const realFetch = s.ctx.fetch;
  let embedCalls = 0;
  s.ctx.fetch = async (url, init) => {
    if (String(url).endsWith("/embeddings")) {
      embedCalls++;
      const { input } = JSON.parse(init.body);
      return new Response(JSON.stringify({ data: input.map((t, index) => ({ index, embedding: vecFor(t) })), usage: { prompt_tokens: 10 } }), { status: 200 });
    }
    return realFetch(url, init);
  };
  const { json } = await s.admin("POST", "/admin/tenants", { name: "Acme", email: "o@acme.test" });
  const key = json.apiKey, id = json.tenant.id;
  await s.admin("PATCH", `/admin/tenants/${id}`, { policy: { minSamples: 5 } });
  const r0 = await fetch(s.base + "/signin/key", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "apiKey=" + key });
  const cookie = r0.headers.get("set-cookie").split(";")[0];
  const dash = async (method, p, body) => { const r = await fetch(s.base + "/app/api" + p, { method, headers: { cookie, "x-wz-ui": "1", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
  const ask = (q) => s.chat(key, { model: "gpt-4o-mini", messages: [{ role: "user", content: q }] }, { "x-wastezero-tag": "support" });

  const created = await dash("POST", "/rules/semantic", { model: "gpt-4o-mini", tag: "support" });
  assert.equal(created.status, 200, JSON.stringify(created.json)); assert.equal(created.json.rule.state, "shadow");
  const ruleId = created.json.rule.id;

  await ask("How do I reset my password?");
  await waitFor(() => embedCalls >= 2);                       // question + answer
  for (const q of ["I forgot my password, how to reset it?", "Password reset: how?", "how can i reset password", "Need a password reset", "reset the password how"]) {
    const r = await ask(q);
    assert.equal(r.headers?.get?.("x-wastezero-cache") ?? null, null, "testing never changes an answer");
  }
  await waitFor(() => s.ctx.rules.get(ruleId).stats.shadow.n >= 5);
  const rule = s.ctx.rules.get(ruleId);
  assert.ok(rule.stats.shadow.passed >= 1, "the mock gives the same answer, which counts as a match");

  const ok = await dash("POST", `/rules/${ruleId}/approve`);
  assert.equal(ok.status, 200, JSON.stringify(ok.json)); assert.equal(ok.json.rule.state, "active");
  s.ctx.random = () => 0.99;                                  // no audit sample this time
  const reused = await fetch(s.base + "/v1/chat/completions", { method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json", "x-wastezero-tag": "support" }, body: JSON.stringify({ model: "gpt-4o-mini", messages: [{ role: "user", content: "Forgot password, reset please" }] }) });
  assert.equal(reused.status, 200); assert.equal(reused.headers.get("x-wastezero-cache"), "similar");
  await waitFor(async () => (await s.ctx.events.all()).some((e) => e.optimization === "semantic_cache"));
  const ev = (await s.ctx.events.all()).find((e) => e.optimization === "semantic_cache");
  assert.ok(ev.savingsUsd > 0 && ev.actualCostUsd > 0 && ev.similarity >= 0.93);
  const diff = await fetch(s.base + "/v1/chat/completions", { method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json", "x-wastezero-tag": "support" }, body: JSON.stringify({ model: "gpt-4o-mini", messages: [{ role: "user", content: "Reset password for account 5521" }] }) });
  assert.equal(diff.headers.get("x-wastezero-cache"), null, "a question with a number only reuses an answer with the same number");
  // No content storage → can't start one.
  await s.admin("PATCH", `/admin/tenants/${id}`, { policy: { residency: { noContentStorage: true } } });
  assert.equal((await dash("POST", "/rules/semantic", { model: "gpt-4o", tag: "x" })).status, 400);
  await s.close(); await provider.close();
});
