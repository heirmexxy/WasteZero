import { isPeriod } from "./util.js";
import { firewallReport, firewallCsv } from "./firewall.js";
import { note } from "./operator.js";
import { setIntegrations, integrationsView, syncRoi, roiReport } from "./roi.js";
import { seatAdvice, DEFAULT_SEAT_PLANS } from "./seats.js";
import { creditsReport } from "./credits.js";
import { batchableReport, BATCH_DISCOUNT } from "./deferred.js";
import { economics } from "./economics.js";
import { benchmarks, demoBenchmarks } from "./benchmarks.js";
import { normalizePolicy } from "./tenants.js";
import { listRuns, buildTrace } from "./traces.js";
import { residencyReport } from "./residency.js";
import { ssoOf, setGoogleSso, googleEnabled } from "./sso.js";
import { vendorReport, setVendors, vendorsView, syncVendors } from "./vendors.js";
import { compareAround, unitEconomics, outcomesFor, sealedReceipts, verifyReceipt, verifyChain, receiptsCsv, tasksFrom, buildReceipt } from "./receipts.js";
import { signToken, verifyToken } from "./tokens.js";
import { receiptHtml } from "./receipt-view.js";
import { layout, sendHtml } from "./ui.js";
import { demoContext } from "./demo.js";

// Customer dashboard API for Security (circuit breaker + firewall) and Insights.
// Mounted under /app/api/security* and /app/api/insights*.

export async function handleInsightsApi(ctx, req, res, tenant, api, url, { json, readJson }) {
  const m = req.method;
  const period = url.searchParams.get("period") || new Date().toISOString().slice(0, 7);
  if (!isPeriod(period)) return json(res, 400, { error: "period must be YYYY-MM" });

  if (m === "GET" && api === "/security") {
    const events = await ctx.events.all();
    return json(res, 200, { firewall: firewallReport(events, tenant, period), breaker: tenant.policy.breaker, paused: ctx.breaker.paused(tenant.id), residency: residencyReport(ctx.config, tenant, events, period),
      sso: { google: ssoOf(tenant), googleAvailable: googleEnabled(ctx.config), accountEmail: tenant.billing?.email || null } });
  }
  if (m === "PUT" && api === "/security/sso") {
    let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: e.message }); }
    let out; try { out = setGoogleSso(ctx.config, tenant, b.google === undefined ? null : b.google); } catch (e) { return json(res, 400, { error: e.message }); }
    await ctx.tenants.doc.save();
    await note(ctx, { actor: `customer:${tenant.id}`, action: "sso", tenantId: tenant.id, message: out ? `Google sign-in: domain ${out.domain || "any"}, ${out.require ? "required" : "optional"}, ${out.admins.length} dashboard admin(s)` : "Google sign-in settings removed" });
    return json(res, 200, { google: out });
  }
  if (m === "GET" && api === "/security.csv") {
    res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="wastezero-security-${period}.csv"` });
    return res.end(firewallCsv(firewallReport(await ctx.events.all(), tenant, period)));
  }
  if (m === "POST" && api === "/security/resume") {
    let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: e.message }); }
    if (typeof b.key !== "string" || !b.key.startsWith(tenant.id + "|")) return json(res, 400, { error: "Unknown session" });
    ctx.breaker.resume(b.key);
    await note(ctx, { actor: `customer:${tenant.id}`, action: "session_resumed", tenantId: tenant.id, message: "Session resumed from the dashboard" });
    return json(res, 200, { paused: ctx.breaker.paused(tenant.id) });
  }
  // ---- subscriptions and shadow AI (vendor admin APIs)
  if (m === "GET" && api === "/subscriptions") return json(res, 200, vendorReport(tenant, await ctx.events.all()));
  if (m === "PUT" && api === "/subscriptions/connections") {
    let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: e.message }); }
    try { setVendors(ctx.config, tenant, b); } catch (e) { return json(res, 400, { error: e.message }); }
    await ctx.tenants.doc.save();
    await note(ctx, { actor: `customer:${tenant.id}`, action: "vendors", tenantId: tenant.id, message: `Subscription connections updated: ${Object.keys(b).join(", ")}` });
    return json(res, 200, vendorsView(tenant));
  }
  if (m === "POST" && api === "/subscriptions/sync") {
    const last = tenant.org?.vendorSync?.at;
    if (last && Date.now() - Date.parse(last) < 60_000) return json(res, 429, { error: "Synced less than a minute ago" });
    await syncVendors(ctx, tenant);
    return json(res, 200, vendorReport(tenant, await ctx.events.all()));
  }
  // ---- agent runs (execution trees)
  if (m === "GET" && api === "/runs") {
    return json(res, 200, listRuns(await ctx.events.all(), tenant.id, { days: Math.min(30, Number(url.searchParams.get("days")) || 7) }));
  }
  if (m === "GET" && api.startsWith("/runs/")) {
    const taskId = decodeURIComponent(api.slice(6));
    const task = tasksFrom(await ctx.events.all(), tenant.id).get(taskId);
    if (!task) return json(res, 404, { error: "No calls seen for this run" });
    return json(res, 200, buildTrace(task.events, { taskId }));
  }
  // ---- tasks, outcomes and receipts
  if (m === "GET" && api === "/receipts/compare") {
    try {
      return json(res, 200, compareAround(tenant, await ctx.events.all(), await outcomesFor(ctx, tenant.id), { taskType: url.searchParams.get("taskType") || null, changeAt: url.searchParams.get("change"), days: url.searchParams.get("days") }));
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (m === "GET" && api === "/receipts") {
    const events = await ctx.events.all();
    const outcomes = await outcomesFor(ctx, tenant.id);
    const sealed = await sealedReceipts(ctx, tenant.id);
    const sealedTasks = new Set(sealed.map((r) => r.taskId));
    const drafts = [...tasksFrom(events, tenant.id, { since: Date.now() - 2 * 86400_000 }).values()].filter((t) => !sealedTasks.has(t.taskId)).slice(-20).reverse()
      .map((t) => ({ taskId: t.taskId, taskType: t.taskType, calls: t.events.length, costUsd: t.events.reduce((a, e) => a + (e.actualCostUsd || 0), 0), lastAt: t.events.at(-1).timestamp }));
    return json(res, 200, { unit: unitEconomics(tenant, events, outcomes), chain: verifyChain(ctx.config, sealed), drafts,
      receipts: sealed.slice(-100).reverse().map(({ lines, ...r }) => r), total: sealed.length });
  }
  if (m === "GET" && api === "/receipts.csv") {
    const list = (await sealedReceipts(ctx, tenant.id)).filter((r) => String(r.issuedAt).startsWith(period));
    res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="wastezero-receipts-${period}.csv"` });
    return res.end(receiptsCsv(list, tenant));
  }
  let rm = api.match(/^\/receipts\/(WZR-[\w-]+)(\/share)?$/);
  if (m === "GET" && rm) {
    const all = await sealedReceipts(ctx, tenant.id);
    const r = all.find((x) => x.id === rm[1]);
    if (!r) return json(res, 404, { error: "Not found" });
    if (rm[2]) return json(res, 200, { url: `${ctx.config.publicBaseUrl}/receipt/${encodeURIComponent(signToken(ctx.config, { k: "rc", t: tenant.id, r: r.id }, 30 * 86400))}`, expiresInDays: 30 });
    const people = new Map((tenant.org?.people || []).map((p) => [p.id, p.name || p.email]));
    const extras = { personName: tenant.org?.settings?.privacyMode ? null : people.get(r.person) || null, teamName: (tenant.org?.teams || []).find((t) => t.id === r.team)?.name || null,
      verification: verifyReceipt(ctx.config, r, all.find((x) => x.seq === r.seq - 1) || null), company: tenant.name };
    return json(res, 200, { receipt: r, ...extras, html: receiptHtml(r, extras) });
  }

  // ---- one call for the Insights tab
  if (m === "GET" && api === "/insights") {
    const events = await ctx.events.all();
    return json(res, 200, {
      roi: roiReport(tenant, events, period), seats: seatAdvice(tenant, events), credits: creditsReport(tenant, events),
      batch: { ...batchableReport(tenant, events), discount: BATCH_DISCOUNT }, margins: economics({ events, tenant }),
      benchmarks: ctx.demo ? demoBenchmarks(tenant, events, period) : benchmarks(ctx, tenant, events, period), policy: { seatPlans: tenant.policy.seatPlans, defaultSeatPlans: DEFAULT_SEAT_PLANS, credits: tenant.policy.credits,
        marginAlertPct: tenant.policy.marginAlertPct, shareBenchmarks: tenant.policy.shareBenchmarks, planPrices: tenant.policy.planPrices }
    });
  }
  if (m === "PATCH" && api === "/insights/settings") {
    let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: e.message }); }
    const allowed = ["seatPlans", "credits", "marginAlertPct", "shareBenchmarks", "planPrices"];
    const patch = Object.fromEntries(Object.entries(b).filter(([k]) => allowed.includes(k)));
    if (!Object.keys(patch).length) return json(res, 400, { error: `Send one of: ${allowed.join(", ")}` });
    try { tenant.policy = normalizePolicy({ ...tenant.policy, ...patch }, tenant.policy); } catch (e) { return json(res, 400, { error: e.message }); }
    await ctx.tenants.doc.save();
    await note(ctx, { actor: `customer:${tenant.id}`, action: "insights_settings", tenantId: tenant.id, message: `Changed ${Object.keys(patch).join(", ")}` });
    return json(res, 200, { ok: true });
  }

  // ---- ROI ledger
  if (m === "GET" && api === "/insights/roi") return json(res, 200, roiReport(tenant, await ctx.events.all(), period));
  if (m === "GET" && api === "/insights/integrations") return json(res, 200, integrationsView(tenant));
  if (m === "PUT" && api === "/insights/integrations") {
    let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: e.message }); }
    let view; try { view = setIntegrations(ctx.config, tenant, b); } catch (e) { return json(res, 400, { error: e.message }); }
    await ctx.tenants.doc.save();
    await note(ctx, { actor: `customer:${tenant.id}`, action: "integrations", tenantId: tenant.id, message: `Integrations updated: ${Object.keys(b).join(", ")}` });
    return json(res, 200, view);
  }
  if (m === "POST" && api === "/insights/roi/sync") {
    const r = await syncRoi(ctx, tenant, period);
    return json(res, 200, { errors: r.errors, report: roiReport(tenant, await ctx.events.all(), period) });
  }
  return json(res, 404, { error: "Not found" });
}

/** Public, read-only receipt page for a share link (signed, 30 days). */
export async function handleReceiptShare(ctx, req, res, url) {
  const m = url.pathname.match(/^\/receipt\/([^/]+)$/);
  if (!m || req.method !== "GET") return null;
  const v = verifyToken(ctx.config, decodeURIComponent(m[1]));
  const tenant = v?.k === "rc" ? ctx.tenants.get(v.t) : null;
  if (!tenant) return sendHtml(res, 404, layout("Receipt · WasteZero", "<h1>This receipt link has expired</h1><p>Ask for a new link from the WasteZero dashboard.</p>"));
  const c = tenant.demo ? demoContext(ctx) : ctx;
  const all = await sealedReceipts(c, tenant.id);
  const r = all.find((x) => x.id === v.r);
  if (!r) return sendHtml(res, 404, layout("Receipt · WasteZero", "<h1>Receipt not found</h1>"));
  const people = new Map((tenant.org?.people || []).map((p) => [p.id, p.name || p.email]));
  const extras = { personName: tenant.org?.settings?.privacyMode ? null : people.get(r.person) || null, teamName: (tenant.org?.teams || []).find((t) => t.id === r.team)?.name || null,
    verification: verifyReceipt(ctx.config, r, all.find((x) => x.seq === r.seq - 1) || null), company: tenant.name };
  return sendHtml(res, 200, layout(`${r.id} · AI Cost Receipt · WasteZero`, `<div class="page-head"><div><div class="eyebrow">AI Cost Receipt</div><h1>${r.id}</h1></div><button class="btn alt sm" onclick="print()">Print or save as PDF</button></div>${receiptHtml(r, extras)}`,
    { wide: true, desc: "A WasteZero AI Cost Receipt: what one AI task cost, what it saved and what it produced." }), { "x-robots-tag": "noindex" });
}
