/**
 * Agent execution tree.
 *
 * An agent run is a task (X-WasteZero-Task). Inside it, each call can say which step it belongs to:
 *   X-WasteZero-Span         id of the step (any id the agent chooses)
 *   X-WasteZero-Parent-Span  the step that started it (for sub-agents and nested steps)
 *   X-WasteZero-Agent        which agent made the call (e.g. planner, researcher)
 *   X-WasteZero-Step         a short label (e.g. "search sources")
 * Without span headers every call is its own step under the run. WasteZero also reads, from the
 * call itself, which tools the model asked to run and whether the tool results it was given
 * look like failures. Only names and counts are kept, never arguments, prompts or answers.
 *
 * From that it builds the tree with cost per step (own and including children), timing, and
 * anomalies: a step that loops on a failing tool, the same call repeated, a context that keeps
 * growing, one step eating most of the budget, calls that failed.
 */

import { createHash } from "node:crypto";

const r6 = (n) => Math.round(n * 1e6) / 1e6;
export const sanitizeSpan = (v) => { const s = String(v || "").trim().slice(0, 80); return /^[\w.:\/#@+-]{1,80}$/.test(s) ? s : null; };
export const sanitizeLabel = (v) => { const s = String(v || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 80); return s || null; };
const ERRORISH = /\b(error|exception|traceback|failed|failure|not found|denied|timed? ?out|refused|invalid)\b|exit code [1-9]|\(exit [1-9]/i;

/** Span headers → event fields (set by the shield on every request). */
export function spanFields(req) {
  const h = req.headers, out = {};
  const span = sanitizeSpan(h["x-wastezero-span"]), parent = sanitizeSpan(h["x-wastezero-parent-span"]);
  const agent = sanitizeLabel(h["x-wastezero-agent"]), step = sanitizeLabel(h["x-wastezero-step"]);
  if (span) out.spanId = span;
  if (parent && parent !== span) out.parentSpanId = parent;
  if (agent) out.agent = agent;
  if (step) out.step = step;
  return out;
}

const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => (typeof p === "string" ? p : p?.text || (typeof p?.content === "string" ? p.content : textOf(p?.content)) || "")).join(" ") : "");

/** Tools the model asked to run in its answer. */
export function toolCallsOf(data, format = "openai") {
  const calls = [];
  if (format === "anthropic") for (const b of data?.content || []) { if (b?.type === "tool_use" && b.name) calls.push(String(b.name).slice(0, 60)); }
  else for (const t of data?.choices?.[0]?.message?.tool_calls || []) { if (t?.function?.name) calls.push(String(t.function.name).slice(0, 60)); }
  return calls.length ? { toolCalls: calls.slice(0, 12) } : {};
}

/**
 * Tool activity of one call: tools the model asked for in its answer, and the tool results it was
 * sent in this request (those after the last assistant turn), with how many look like errors.
 */
export function toolFields(body, data, format = "openai") {
  const out = { ...toolCallsOf(data, format) };
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  let i = msgs.length - 1;
  while (i >= 0 && msgs[i]?.role !== "assistant") i--;
  // Name the tools whose results came back, from the assistant turn that asked for them.
  const names = new Map();
  const asked = msgs[i];
  if (asked) {
    for (const t of asked.tool_calls || []) if (t?.id) names.set(t.id, t.function?.name);
    if (Array.isArray(asked.content)) for (const b of asked.content) if (b?.type === "tool_use") names.set(b.id, b.name);
  }
  let results = 0, errors = 0; const errored = [], seen = [];
  for (const m of msgs.slice(i + 1)) {
    const blocks = m?.role === "tool" ? [{ id: m.tool_call_id, text: textOf(m.content), isErr: false }]
      : Array.isArray(m?.content) ? m.content.filter((b) => b?.type === "tool_result").map((b) => ({ id: b.tool_use_id, text: textOf(b.content), isErr: b.is_error === true })) : [];
    for (const b of blocks) {
      results++;
      // A short fingerprint and size of each tool result (never the text), to spot the same file or output fed again.
      if (b.text && b.text.length >= 200 && seen.length < 12) seen.push([createHash("sha256").update(b.text).digest("hex").slice(0, 10), Math.ceil(b.text.length / 4)]);
      if (b.isErr || ERRORISH.test(b.text.slice(0, 2000))) { errors++; const n = names.get(b.id); if (n && errored.length < 6) errored.push(String(n).slice(0, 60)); }
    }
  }
  if (seen.length) out.toolResultHashes = seen;
  if (results) { out.toolResults = results; if (errors) { out.toolErrors = errors; if (errored.length) out.toolErrorNames = errored; } }
  return out;
}

const endOf = (e) => Date.parse(e.timestamp) + (e.latencyMs || 0);

/** Build the execution tree of one run from its events. */
export function buildTrace(events, { taskId = null } = {}) {
  const calls = events.filter((e) => e.timestamp).slice().sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  if (!calls.length) return null;
  const nodes = new Map();
  const node = (id, init) => { let n = nodes.get(id); if (!n) { n = { id, parentId: null, agent: null, step: null, calls: [], children: [], tools: {}, toolErrors: 0, errors: 0 }; nodes.set(id, n); } Object.assign(n, init && Object.fromEntries(Object.entries(init).filter(([, v]) => v != null))); return n; };
  calls.forEach((e, i) => {
    const id = e.spanId || `call-${i + 1}`;
    const n = node(id, { agent: e.agent || null, step: e.step || null });
    if (e.parentSpanId && !n.parentId) n.parentId = e.parentSpanId;
    n.calls.push(e);
    for (const t of e.toolCalls || []) n.tools[t] = (n.tools[t] || 0) + 1;
    n.toolErrors += e.toolErrors || 0;
    if (e.status >= 400) n.errors++;
  });
  // Parents named but never called directly still appear (an orchestrator that only delegates).
  for (const n of [...nodes.values()]) if (n.parentId && !nodes.has(n.parentId)) node(n.parentId, { step: n.parentId });
  const roots = [];
  for (const n of nodes.values()) {
    const p = n.parentId && nodes.get(n.parentId);
    if (p && !isAncestor(nodes, n.id, p.id)) p.children.push(n); else { n.parentId = null; roots.push(n); }
  }
  const t0 = Date.parse(calls[0].timestamp), t1 = Math.max(...calls.map(endOf));
  const finish = (n, depth) => {
    n.depth = depth;
    n.children.sort((a, b) => firstAt(a) - firstAt(b));
    n.children.forEach((c) => finish(c, depth + 1));
    n.costUsd = r6(n.calls.reduce((a, e) => a + (e.actualCostUsd || 0), 0));
    n.savedUsd = r6(n.calls.reduce((a, e) => a + (e.savingsUsd || 0), 0));
    n.totalCostUsd = r6(n.costUsd + n.children.reduce((a, c) => a + c.totalCostUsd, 0));
    n.tokens = n.calls.reduce((a, e) => a + (e.promptTokens || 0) + (e.completionTokens || 0), 0);
    const all = allCalls(n);
    n.startMs = all.length ? Math.min(...all.map((e) => Date.parse(e.timestamp))) - t0 : 0;
    n.endMs = all.length ? Math.max(...all.map(endOf)) - t0 : 0;
    n.models = [...new Set(n.calls.map((e) => e.servedModel || e.requestedModel).filter(Boolean))];
    n.label = n.step || (n.agent && n.calls.length ? `${n.agent}` : null) || (n.id.startsWith("call-") ? `Call ${n.id.slice(5)}` : n.id);
  };
  roots.sort((a, b) => firstAt(a) - firstAt(b)).forEach((r) => finish(r, 0));
  const flat = [];
  const walk = (n) => { flat.push(n); n.children.forEach(walk); };
  roots.forEach(walk);
  const total = r6(calls.reduce((a, e) => a + (e.actualCostUsd || 0), 0));
  const anomalies = findAnomalies(flat, total);
  for (const a of anomalies) { const n = nodes.get(a.nodeId); if (n) (n.flags ||= []).push(a.kind); }
  const agents = [...new Set(calls.map((e) => e.agent).filter(Boolean))];
  const result = {
    taskId: taskId || calls[0].taskId || null, taskType: calls.find((e) => e.taskType)?.taskType || null,
    startedAt: calls[0].timestamp, durationMs: t1 - t0, calls: calls.length, steps: flat.length, agents,
    depth: Math.max(...flat.map((n) => n.depth)) + 1, costUsd: total,
    savedUsd: r6(calls.reduce((a, e) => a + (e.savingsUsd || 0), 0)),
    tokens: calls.reduce((a, e) => a + (e.promptTokens || 0) + (e.completionTokens || 0), 0),
    toolCalls: calls.reduce((a, e) => a + (e.toolCalls?.length || 0), 0), anomalies, wasteUsd: 0,
    tree: roots.map(strip)
  };
  result.wasteUsd = wasteOf(result);
  return result;
}

function isAncestor(nodes, id, start) {           // would linking id under start make a cycle?
  for (let cur = nodes.get(start), hops = 0; cur && hops < 200; cur = cur.parentId && nodes.get(cur.parentId), hops++) if (cur.id === id) return true;
  return false;
}
const firstAt = (n) => Math.min(...allCalls(n).map((e) => Date.parse(e.timestamp)), Infinity);
const allCalls = (n) => [...n.calls, ...n.children.flatMap(allCalls)];
function strip(n) {
  return {
    id: n.id, label: n.label, agent: n.agent, depth: n.depth, startMs: n.startMs, endMs: n.endMs, models: n.models,
    calls: n.calls.length, costUsd: n.costUsd, totalCostUsd: n.totalCostUsd, savedUsd: n.savedUsd, tokens: n.tokens,
    tools: n.tools, toolErrors: n.toolErrors, errors: n.errors, flags: n.flags || [],
    callList: n.calls.slice(0, 50).map((e) => ({ at: e.timestamp, model: e.servedModel || e.requestedModel || null, costUsd: e.actualCostUsd ?? 0, savedUsd: e.savingsUsd ?? 0,
      promptTokens: e.promptTokens || 0, completionTokens: e.completionTokens || 0, latencyMs: e.latencyMs || 0, status: e.status, toolCalls: e.toolCalls || [], toolErrors: e.toolErrors || 0, optimization: e.optimization || null })),
    children: n.children.map(strip)
  };
}

function findAnomalies(flat, total) {
  const out = [];
  const add = (n, kind, severity, text, wasteUsd = null) => out.push({ nodeId: n.id, label: n.label, kind, severity, text, wasteUsd: wasteUsd == null ? null : r6(wasteUsd) });
  for (const n of flat) {
    // Loop on a failing tool: three or more calls in a row fed an error from the same tool.
    let run = 0, runCost = 0, tool = null, worst = { n: 0, cost: 0, tool: null };
    for (const e of n.calls) {
      const t = e.toolErrors ? (e.toolErrorNames?.[0] || "a tool") : null;
      if (t && (t === tool || run === 0)) { run++; runCost += e.actualCostUsd || 0; tool = t; } else if (t) { run = 1; runCost = e.actualCostUsd || 0; tool = t; } else { run = 0; runCost = 0; tool = null; }
      if (run > worst.n) worst = { n: run, cost: runCost, tool };
    }
    if (worst.n >= 3) add(n, "tool_loop", "high", `Retried after ${worst.tool} failed ${worst.n} times in a row. Stop or change approach after two failures.`, worst.cost - (worst.cost / worst.n) * 2);
    // Same call repeated: identical request fingerprints back to back.
    let rep = 1, repMax = 1, repCost = 0;
    for (let i = 1; i < n.calls.length; i++) {
      if (n.calls[i].fingerprint && n.calls[i].fingerprint === n.calls[i - 1].fingerprint) { rep++; repCost += n.calls[i].actualCostUsd || 0; repMax = Math.max(repMax, rep); } else rep = 1;
    }
    if (repMax >= 3) add(n, "repeated_call", "medium", `Sent the identical request ${repMax} times. Reuse the first answer.`, repCost);
    // Context keeps growing: the prompt more than tripled across 5+ calls in one step.
    const p = n.calls.map((e) => e.promptTokens || 0).filter(Boolean);
    if (p.length >= 5 && p.at(-1) > 3 * p[0] && p.at(-1) > 20000) {
      const extra = n.calls.slice(Math.ceil(n.calls.length / 2)).reduce((a, e) => a + (e.actualCostUsd || 0), 0) * 0.4;
      add(n, "context_growth", "medium", `Its prompt grew from ${p[0].toLocaleString()} to ${p.at(-1).toLocaleString()} tokens. Summarise or trim history between steps.`, extra);
    }
    const inj = n.calls.filter((e) => e.firewall?.injection);
    if (inj.length) {
      const kinds = [...new Set(inj.flatMap((e) => Object.keys(e.firewall.injection)))].map((k) => k.replace(/_/g, " ")).join(", ");
      const fromTool = inj.some((e) => e.firewall.injectionWhere?.includes("tool"));
      add(n, "injection", "high", `${fromTool ? "A tool result" : "A message"} it was given looked like a prompt injection (${kinds}). Check that source before trusting what this step did next.`);
    }
    if (n.errors) add(n, "errors", n.errors >= 3 ? "high" : "low", `${n.errors} call${n.errors === 1 ? "" : "s"} failed or were refused.`);
  }
  // One step eats most of the budget (own cost, not counting its children).
  if (flat.length >= 3 && total > 0) {
    const own = flat.map((n) => n.costUsd).sort((a, b) => a - b);
    const median = own[Math.floor(own.length / 2)] || 0;
    for (const n of flat) if (n.costUsd > 0.5 * total && n.costUsd > 3 * Math.max(median, 1e-9)) add(n, "hot_step", "low", `Took ${Math.round((n.costUsd / total) * 100)}% of this run's cost${n.models.length ? ` on ${n.models.join(", ")}` : ""}. Check whether a smaller model or less context would do.`);
  }
  // Re-reading: the same file or tool output fed to the model again and again across the run.
  const firstSeen = new Map(); let repeats = 0, repeatTok = 0, repeatCost = 0; let worstNode = null, worstN = 0;
  const perNode = new Map();
  for (const n of flat) for (const e of n.calls) for (const [h, tok] of e.toolResultHashes || []) {
    if (firstSeen.has(h)) {
      repeats++; repeatTok += tok;
      const share = e.promptTokens ? Math.min(1, tok / e.promptTokens) : 0;
      repeatCost += (e.actualCostUsd || 0) * share;
      const c = (perNode.get(n) || 0) + 1; perNode.set(n, c); if (c > worstN) { worstN = c; worstNode = n; }
    } else firstSeen.set(h, true);
  }
  if (repeats >= 5 && worstNode) add(worstNode, "rereading", repeats >= 15 ? "high" : "medium",
    `Read the same files or tool outputs ${repeats} more times (about ${repeatTok.toLocaleString()} tokens). A code map such as Graphify, or keeping results the agent already has, avoids re-reading.`, repeatCost);
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || (b.wasteUsd || 0) - (a.wasteUsd || 0));
}

/** Money a run spent on problems: per step the largest estimate (they overlap), never more than the step cost. */
export function wasteOf(t) {
  const per = new Map();
  for (const a of t.anomalies) if (a.wasteUsd) per.set(a.nodeId, Math.max(per.get(a.nodeId) || 0, a.wasteUsd));
  const cost = new Map();
  const walk = (n) => { cost.set(n.id, n.costUsd); n.children.forEach(walk); };
  t.tree.forEach(walk);
  let sum = 0;
  for (const [id, w] of per) sum += Math.min(w, cost.get(id) ?? w);
  return r6(sum);
}

/** Recent agent runs (tasks with steps or tool use), newest first, with their anomaly counts. */
export function listRuns(events, tenantId, { days = 7, limit = 100 } = {}) {
  const since = Date.now() - days * 86400_000;
  const by = new Map();
  for (const e of events) {
    if (e.tenantId !== tenantId || !e.taskId || Date.parse(e.timestamp) < since) continue;
    let l = by.get(e.taskId); if (!l) by.set(e.taskId, (l = []));
    l.push(e);
  }
  const runs = [];
  for (const [taskId, list] of by) {
    if (!list.some((e) => e.spanId || e.agent) && !(list.length >= 2 && list.some((e) => e.toolCalls || e.toolResults))) continue;
    const t = buildTrace(list, { taskId });
    const issues = t.anomalies.filter((a) => a.severity !== "low");
    runs.push({ taskId, taskType: t.taskType, startedAt: t.startedAt, durationMs: t.durationMs, calls: t.calls, steps: t.steps, agents: t.agents, depth: t.depth,
      costUsd: t.costUsd, savedUsd: t.savedUsd, toolCalls: t.toolCalls, anomalies: issues.length, notes: t.anomalies.length - issues.length, worst: issues[0]?.severity || null,
      wasteUsd: wasteOf(t) });
  }
  runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const flagged = runs.filter((r) => r.anomalies);
  return {
    days, total: runs.length, flagged: flagged.length,
    costUsd: r6(runs.reduce((a, r) => a + r.costUsd, 0)), wasteUsd: r6(runs.reduce((a, r) => a + r.wasteUsd, 0)),
    runs: runs.slice(0, limit)
  };
}
