import test from "node:test";
import assert from "node:assert/strict";
import { startMockProvider, startApp, waitFor, ask } from "./helpers.js";
import { toolFields, toolCallsOf, buildTrace, listRuns, spanFields } from "../src/traces.js";

let provider;
test.before(async () => { provider = await startMockProvider(); });
test.after(async () => { await provider.close(); });

test("reads tool activity from OpenAI and Anthropic shapes without keeping arguments", () => {
  const oai = { messages: [{ role: "user", content: "go" },
    { role: "assistant", content: null, tool_calls: [{ id: "a", type: "function", function: { name: "run_tests", arguments: '{"secret":"x"}' } }, { id: "b", type: "function", function: { name: "read_file", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "a", content: "Error: 3 tests failed (exit 1)" }, { role: "tool", tool_call_id: "b", content: "file contents" }] };
  assert.deepEqual(toolFields(oai, null), { toolResults: 2, toolErrors: 1, toolErrorNames: ["run_tests"] });
  assert.deepEqual(toolCallsOf({ choices: [{ message: { tool_calls: [{ function: { name: "web_search", arguments: "{}" } }] } }] }), { toolCalls: ["web_search"] });
  const ant = { messages: [{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "bash", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: [{ type: "text", text: "no" }] }] }] };
  assert.deepEqual(toolFields(ant, { content: [{ type: "tool_use", name: "edit" }] }, "anthropic"), { toolCalls: ["edit"], toolResults: 1, toolErrors: 1, toolErrorNames: ["bash"] });
  assert.ok(!JSON.stringify(toolFields(oai, null)).includes("secret"));
  assert.deepEqual(spanFields({ headers: { "x-wastezero-span": "s1", "x-wastezero-parent-span": "s1", "x-wastezero-agent": "<b>x</b>", "x-wastezero-step": "Search" } }), { spanId: "s1", agent: "bx/b", step: "Search" });
});

test("builds a nested tree with own and total cost, and flags loops, repeats, growth and hot steps", () => {
  const ts = (s) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
  const ev = [
    { timestamp: ts(0), spanId: "plan", agent: "orchestrator", step: "Plan", actualCostUsd: 0.1, promptTokens: 100, status: 200 },
    { timestamp: ts(5), spanId: "r1", parentSpanId: "plan", agent: "researcher", actualCostUsd: 0.05, promptTokens: 1000, status: 200, toolCalls: ["fetch"] },
    ...Array.from({ length: 5 }, (_, i) => ({ timestamp: ts(10 + i), spanId: "r2", parentSpanId: "plan", agent: "researcher", actualCostUsd: 0.2, promptTokens: 8000 * (i + 1), status: 200, toolErrors: 1, toolErrorNames: ["fetch"], fingerprint: "same" })),
    { timestamp: ts(30), spanId: "rev", parentSpanId: "ghost", actualCostUsd: 0.01, status: 500 },
    { timestamp: ts(31), spanId: "a", parentSpanId: "b", actualCostUsd: 0 }, { timestamp: ts(32), spanId: "b", parentSpanId: "a", actualCostUsd: 0 }
  ];
  const t = buildTrace(ev, { taskId: "x" });
  const plan = t.tree.find((n) => n.id === "plan");
  assert.equal(plan.children.length, 2);
  assert.equal(plan.costUsd, 0.1); assert.ok(Math.abs(plan.totalCostUsd - 1.15) < 1e-9);
  assert.ok(t.tree.some((n) => n.id === "ghost" && n.children[0].id === "rev"), "a parent that never called still appears");
  assert.ok(t.tree.length >= 3, "a parent cycle doesn't hang or drop steps");
  const kinds = t.anomalies.map((a) => a.kind);
  for (const k of ["tool_loop", "repeated_call", "context_growth", "hot_step", "errors"]) assert.ok(kinds.includes(k), k);
  assert.equal(t.anomalies[0].kind, "tool_loop");
  assert.ok(t.tree.find((n) => n.id === "plan").children.find((c) => c.id === "r2").flags.includes("tool_loop"));
});

test("end to end: span headers and tool results become a trace via the API and the dashboard", async () => {
  const vm = await import("node:vm");
  const s = await startApp({ OPENAI_BASE_URL: provider.url, PUBLIC_BASE_URL: "http://wz.test" });
  const { json } = await s.admin("POST", "/admin/tenants", { name: "Acme", email: "o@acme.test" });
  const key = json.apiKey;
  const h = (span, parent, agent) => ({ "x-wastezero-task": "run-1", "x-wastezero-task-type": "research", "x-wastezero-span": span, ...(parent ? { "x-wastezero-parent-span": parent } : {}), "x-wastezero-agent": agent, "x-wastezero-step": agent + " step" });
  await s.chat(key, ask("t1"), h("plan", null, "orchestrator"));
  const withTool = { ...ask("t2"), messages: [{ role: "user", content: "t2" }, { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "web_search", arguments: "{}" } }] }, { role: "tool", tool_call_id: "c1", content: "Error: timed out" }] };
  for (let i = 0; i < 3; i++) await s.chat(key, withTool, h("r1", "plan", "researcher"));
  await waitFor(async () => (await s.ctx.events.all()).filter((e) => e.taskId === "run-1").length >= 4);
  const tr = await s.call("GET", "/v1/tasks/run-1/trace", { key });
  assert.equal(tr.status, 200, tr.text);
  assert.equal(tr.json.tree[0].id, "plan"); assert.equal(tr.json.tree[0].children[0].id, "r1");
  assert.equal(tr.json.tree[0].children[0].toolErrors, 3);
  assert.ok(tr.json.anomalies.some((a) => a.kind === "tool_loop"));
  assert.equal((await s.call("GET", "/v1/tasks/nope/trace", { key })).status, 404);
  const runs = await s.call("GET", "/v1/runs", { key });
  assert.equal(runs.json.total, 1); assert.equal(runs.json.flagged, 1);
  const c = (await fetch(s.base + "/demo", { redirect: "manual" })).headers.get("set-cookie").split(";")[0];
  const demo = await (await fetch(s.base + "/app/api/runs", { headers: { cookie: c } })).json();
  assert.ok(demo.total > 10 && demo.flagged > 0);
  const one = await (await fetch(s.base + "/app/api/runs/" + encodeURIComponent(demo.runs.find((r) => r.anomalies).taskId), { headers: { cookie: c } })).json();
  assert.ok(one.tree.length && one.anomalies.length);
  const js = await (await fetch(s.base + "/app/runs.js")).text();
  assert.doesNotThrow(() => new vm.Script(js));
  await s.close();
});

test("re-reading: the same tool output fed again is flagged; only fingerprints are kept", async () => {
  const { toolFields: tf } = await import("../src/traces.js");
  const file = "x".repeat(4000);
  const body = { messages: [{ role: "assistant", content: null, tool_calls: [{ id: "a", function: { name: "read_file" } }] }, { role: "tool", tool_call_id: "a", content: file }] };
  const f = tf(body, null);
  assert.equal(f.toolResultHashes.length, 1); assert.equal(f.toolResultHashes[0][1], 1000);
  assert.ok(!JSON.stringify(f).includes("xxxx"));
  const ts = (i) => new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
  const ev = Array.from({ length: 7 }, (_, i) => ({ timestamp: ts(i), actualCostUsd: 0.1, promptTokens: 5000, status: 200, ...f }));
  const t = buildTrace(ev, { taskId: "r" });
  const a = t.anomalies.find((x) => x.kind === "rereading");
  assert.ok(a && /6 more times/.test(a.text) && a.wasteUsd > 0);
});

test("before and after a change: cost and tokens per task either side of the date", async () => {
  const { compareAround } = await import("../src/receipts.js");
  const now = Date.UTC(2026, 5, 30), DAY = 86400_000, change = now - 10 * DAY;
  const ev = [];
  for (let d = 1; d <= 9; d++) for (let k = 0; k < 3; k++) {
    ev.push({ tenantId: "t", taskId: `b${d}${k}`, taskType: "code-change", timestamp: new Date(change - d * DAY).toISOString(), actualCostUsd: 1, promptTokens: 1000 });
    ev.push({ tenantId: "t", taskId: `a${d}${k}`, taskType: "code-change", timestamp: new Date(change + d * DAY).toISOString(), actualCostUsd: 0.6, promptTokens: 700 });
  }
  const outcomes = new Map(ev.map((e) => [e.taskId, { success: true }]));
  const c = compareAround({ id: "t" }, ev, outcomes, { taskType: "code-change", changeAt: new Date(change).toISOString(), days: 10, now });
  assert.equal(c.before.tasks, 27); assert.equal(c.after.tasks, 27);
  assert.equal(c.change.costPerTaskPct, -40); assert.equal(c.change.tokensPerTaskPct, -30); assert.equal(c.enough, true);
  assert.throws(() => compareAround({ id: "t" }, ev, outcomes, { changeAt: "nope" }), /date/);
});
