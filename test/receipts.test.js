import test from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { startMockProvider, startApp, waitFor, ask } from "./helpers.js";
import { verifyChain, sealDue } from "../src/receipts.js";
import { allowedBy } from "../src/tenants.js";

let provider;
test.before(async () => { provider = await startMockProvider(); });
test.after(async () => { await provider.close(); });

async function customer(policy = {}) {
  const s = await startApp({ OPENAI_BASE_URL: provider.url, PUBLIC_BASE_URL: "http://wz.test" });
  const { json } = await s.admin("POST", "/admin/tenants", { name: "Acme", email: "owner@acme.test" });
  if (Object.keys(policy).length) assert.equal((await s.call("PATCH", "/v1/wastezero/settings", { key: json.apiKey, body: policy })).status, 200);
  return { ...s, key: json.apiKey, tenantId: json.tenant.id };
}
const task = (id, type = "support-resolution") => ({ "x-wastezero-task": id, "x-wastezero-task-type": type });

test("calls are grouped into a task; reporting the outcome seals a signed, chained receipt", async () => {
  const s = await customer();
  for (const m of ["a", "b", "c"]) assert.equal((await s.chat(s.key, ask("t1 " + m), task("conv-001"))).status, 200);
  await waitFor(async () => (await s.ctx.events.all()).filter((e) => e.taskId === "conv-001").length === 3);
  const draft = await s.call("GET", "/v1/tasks/conv-001/receipt", { key: s.key });
  assert.equal(draft.json.status, "draft"); assert.equal(draft.json.calls, 3);
  const out = await s.call("POST", "/v1/outcomes", { key: s.key, body: { task_id: "conv-001", success: true, value_usd: 4.5, human_minutes_saved: 6 } });
  assert.equal(out.status, 200, out.text); assert.equal(out.json.status, "sealed");
  const r = (await s.call("GET", `/v1/receipts/${out.json.receipt_id}`, { key: s.key })).json;
  assert.equal(r.taskType, "support-resolution"); assert.equal(r.lines.length, 3);
  assert.equal(r.outcome.success, true); assert.equal(r.outcome.valueUsd, 4.5);
  assert.ok(Math.abs(r.totals.actualUsd - 3 * 0.0045) < 1e-9);
  assert.equal(r.economics.returnOnAiSpend, Math.round(4.5 / r.totals.actualUsd * 100) / 100);
  assert.equal(r.seq, 1); assert.equal(r.prevHash, null);
  assert.equal((await s.call("GET", `/v1/receipts/${r.id}/verify`, { key: s.key })).json.valid, true);
  assert.ok(!JSON.stringify(r).includes("t1 a"), "no prompt text in a receipt");
  // a second task chains onto the first
  await s.chat(s.key, ask("t2"), task("conv-002"));
  await waitFor(async () => (await s.ctx.events.all()).some((e) => e.taskId === "conv-002"));
  const r2 = (await s.call("POST", "/v1/outcomes", { key: s.key, body: { task_id: "conv-002", success: false } })).json;
  const second = (await s.call("GET", `/v1/receipts/${r2.receipt_id}`, { key: s.key })).json;
  assert.equal(second.prevHash, r.hash); assert.equal(second.seq, 2);
  // reporting again doesn't issue a second receipt
  assert.equal((await s.call("POST", "/v1/outcomes", { key: s.key, body: { task_id: "conv-002", success: true } })).json.receipt_id, r2.receipt_id);
  // tampering is detected
  const file = path.join(s.dataDir, "receipts.jsonl");
  const lines = (await readFile(file, "utf8")).trim().split("\n");
  const doctored = JSON.parse(lines[0]); doctored.totals.actualUsd = 0.0001;
  const chainOk = verifyChain(s.ctx.config, lines.map((l) => JSON.parse(l)));
  assert.equal(chainOk.valid, true);
  const chainBad = verifyChain(s.ctx.config, [doctored, JSON.parse(lines[1])]);
  assert.equal(chainBad.valid, false); assert.deepEqual(chainBad.broken, [doctored.id]);
  assert.equal(verifyChain(s.ctx.config, [JSON.parse(lines[1])]).valid, false, "a deleted receipt breaks the chain");
  // other customers can't read it
  const other = (await s.admin("POST", "/admin/tenants", { name: "B", email: "b@b.test" })).json.apiKey;
  assert.equal((await s.call("GET", `/v1/receipts/${r.id}`, { key: other })).status, 404);
  await s.close();
});

test("outcome input is validated; batches up to 1,000", async () => {
  const s = await customer();
  assert.equal((await s.call("POST", "/v1/outcomes", { key: s.key, body: { task_id: "x", success: "yes" } })).status, 400);
  assert.equal((await s.call("POST", "/v1/outcomes", { key: s.key, body: { task_id: "bad id with spaces", success: true } })).status, 400);
  assert.equal((await s.call("POST", "/v1/outcomes", { key: s.key, body: { task_id: "x", success: true, value_usd: -3 } })).status, 400);
  const b = await s.call("POST", "/v1/outcomes", { key: s.key, body: { outcomes: [{ task_id: "a1", success: true }, { task_id: "a2", success: false }] } });
  assert.equal(b.status, 200); assert.equal(b.json.accepted.length, 2); assert.match(b.json.accepted[0].status, /no calls seen/);
  await s.close();
});

test("tasks without an outcome are sealed after a day of quiet; cost per successful outcome by task type", async () => {
  const s = await customer();
  const add = (taskId, taskType, cost, ts = new Date().toISOString(), model = "gpt-4o") => s.ctx.events.add({ timestamp: ts, tenantId: s.tenantId, status: 200, taskId, taskType, actualCostUsd: cost, baselineCostUsd: cost, savingsUsd: 0, servedModel: model, requestedModel: model });
  for (let i = 0; i < 30; i++) { await add(`bill-${i}`, "billing", 0.04, undefined, "gpt-4o-mini"); await add(`tech-${i}`, "technical", 0.31); }
  for (let i = 0; i < 30; i++) {
    await s.call("POST", "/v1/outcomes", { key: s.key, body: { task_id: `bill-${i}`, success: i % 10 !== 0, value_usd: 3 } });
    await s.call("POST", "/v1/outcomes", { key: s.key, body: { task_id: `tech-${i}`, success: i % 2 === 0, value_usd: 9 } });
  }
  const ue = (await s.call("GET", "/v1/unit-economics", { key: s.key })).json;
  const bill = ue.taskTypes.find((t) => t.taskType === "billing"), tech = ue.taskTypes.find((t) => t.taskType === "technical");
  assert.equal(bill.successRate, 0.9); assert.equal(tech.successRate, 0.5);
  assert.ok(Math.abs(bill.costPerSuccessUsd - 0.04 * 30 / 27) < 1e-6);
  assert.ok(Math.abs(tech.costPerSuccessUsd - 0.31 * 30 / 15) < 1e-6);
  assert.ok(bill.returnOnAiSpend > 1);
  await add("quiet-1", "billing", 0.05, new Date(Date.now() - 2 * 86400_000).toISOString());
  await add("fresh-1", "billing", 0.05);
  const n = await sealDue(s.ctx);
  const all = (await s.call("GET", "/v1/receipts?limit=500", { key: s.key })).json.data;
  assert.ok(all.some((r) => r.taskId === "quiet-1" && r.outcome.reported === false), "quiet task sealed without an outcome");
  assert.ok(!all.some((r) => r.taskId === "fresh-1"), "recent task waits for its outcome");
  assert.ok(n >= 1);
  await s.close();
});

test("a budget-forced cheaper model is not a verified saving on the receipt", async () => {
  const s = await customer();
  const now = new Date().toISOString();
  await s.ctx.events.add({ timestamp: now, tenantId: s.tenantId, status: 200, taskId: "b1", actualCostUsd: 0.001, baselineCostUsd: 0.01, savingsUsd: 0, budgetFallbackFrom: "gpt-4o", servedModel: "gpt-4o-mini", requestedModel: "gpt-4o-mini" });
  await s.ctx.events.add({ timestamp: now, tenantId: s.tenantId, status: 200, taskId: "b1", actualCostUsd: 0.002, baselineCostUsd: 0.005, savingsUsd: 0.003, optimization: "route", servedModel: "gpt-4o-mini", requestedModel: "gpt-4o" });
  const r = (await s.call("GET", "/v1/tasks/b1/receipt", { key: s.key })).json;
  assert.equal(r.totals.verifiedSavingUsd, 0.003);
  assert.equal(r.totals.excludedFromSavingsUsd, 0.009);
  assert.equal(r.lines[0].method, "Budget limit (not a saving)");
  await s.close();
});

test("model and provider allowlists block requests and stop routing to models outside them", async () => {
  assert.equal(allowedBy({ allowedModels: ["claude-*", "gpt-4o-mini"] }, "anthropic", "claude-sonnet-4-5"), true);
  assert.equal(allowedBy({ allowedModels: ["claude-*", "gpt-4o-mini"] }, "openai", "gpt-4o"), false);
  assert.equal(allowedBy({ allowedProviders: ["anthropic"] }, "openai", "gpt-4o-mini"), false);
  assert.equal(allowedBy({}, "openai", "anything"), true);
  const s = await customer({ allowedModels: ["gpt-4o"] });
  const r = await s.chat(s.key, ask("not allowed"), {});
  assert.equal(r.status, 200, "gpt-4o itself is allowed");
  await s.call("PATCH", "/v1/wastezero/settings", { key: s.key, body: { allowedModels: ["gpt-4o-mini"] } });
  const blocked = await s.chat(s.key, ask("blocked"));
  assert.equal(blocked.status, 403); assert.equal(blocked.json.error.code, "model_not_allowed");
  assert.equal((await s.call("PATCH", "/v1/wastezero/settings", { key: s.key, body: { allowedModels: ["bad name!"] } })).status, 400);
  await s.close();
});

test("dashboard: receipts list, detail with verification, CSV export, finance share link, valid script", async () => {
  const vm = await import("node:vm");
  const s = await customer();
  await s.chat(s.key, ask("d1"), task("conv-9", "billing-support"));
  await waitFor(async () => (await s.ctx.events.all()).some((e) => e.taskId === "conv-9"));
  const id = (await s.call("POST", "/v1/outcomes", { key: s.key, body: { task_id: "conv-9", success: true, value_usd: 3 } })).json.receipt_id;
  const r0 = await fetch(s.base + "/signin/key", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "apiKey=" + s.key });
  const cookie = r0.headers.get("set-cookie").split(";")[0];
  const get = async (p) => { const r = await fetch(s.base + "/app/api" + p, { headers: { cookie } }); return { status: r.status, text: await r.text() }; };
  const list = JSON.parse((await get("/receipts")).text);
  assert.equal(list.total, 1); assert.equal(list.chain.valid, true);
  assert.equal(list.unit.taskTypes[0].taskType, "billing-support");
  const d = JSON.parse((await get("/receipts/" + id)).text);
  assert.equal(d.verification.valid, true); assert.match(d.html, /AI COST RECEIPT/); assert.match(d.html, /VERIFIED/);
  const csv = (await get("/receipts.csv?period=" + new Date().toISOString().slice(0, 7))).text;
  assert.match(csv, /^receipt_id,issued_at,task_id/); assert.match(csv, new RegExp(id));
  const share = JSON.parse((await get("/receipts/" + id + "/share")).text);
  const page = await fetch(share.url.replace("http://wz.test", s.base));
  assert.equal(page.status, 200); assert.match(await page.text(), /AI COST RECEIPT/);
  assert.equal((await fetch(s.base + "/receipt/forged")).status, 404);
  const js = await (await fetch(s.base + "/app/receipts.js")).text();
  assert.doesNotThrow(() => new vm.Script(js));
  await s.close();
});

test("the demo shows sealed receipts with an intact chain and cost per successful outcome", async () => {
  const s = await customer();
  const c = (await fetch(s.base + "/demo", { redirect: "manual" })).headers.get("set-cookie").split(";")[0];
  const r = await (await fetch(s.base + "/app/api/receipts", { headers: { cookie: c } })).json();
  assert.ok(r.total > 100); assert.equal(r.chain.valid, true);
  assert.ok(r.unit.taskTypes.some((t) => t.taskType === "technical-support" && t.costPerSuccessUsd > 0));
  assert.ok(!(await s.ctx.receipts.receipts.all()).length, "demo receipts are never written to the real ledger");
  await s.close();
});
