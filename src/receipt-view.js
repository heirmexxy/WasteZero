import { escapeHtml as e } from "./util.js";

/** The AI Cost Receipt as HTML: a printable "paper" receipt beside the evidence panels. */

const usd = (n, d) => (n == null ? "–" : "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: d ?? (Math.abs(n) < 1 ? 4 : 2), maximumFractionDigits: d ?? (Math.abs(n) < 1 ? 4 : 2) }));
const when = (t) => (t ? new Date(t).toISOString().replace("T", " ").slice(0, 19) + " UTC" : "–");
const dur = (ms) => (ms == null ? "–" : ms < 1000 ? `${ms} ms` : ms < 120000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60000)} min`);
const pct = (x) => (x == null ? "–" : `${Math.round(x * 1000) / 10}%`);

export const RECEIPT_CSS = `
.rc{display:grid;grid-template-columns:minmax(280px,380px) minmax(0,1fr);gap:20px;align-items:start}
.paper{background:#fff;border:1px solid var(--line);border-radius:6px;box-shadow:var(--shadow-lg);padding:26px 24px 30px;font-family:var(--mono);font-size:12.5px;line-height:1.55;position:relative}
.paper::after{content:"";position:absolute;left:0;right:0;bottom:-10px;height:10px;background:radial-gradient(circle at 6px -2px,transparent 7px,#fff 7.5px) 0 0/12px 10px repeat-x}
.paper h4{font-family:var(--font);font-size:13px;letter-spacing:.16em;text-align:center;margin:6px 0 2px}
.paper .c{text-align:center}.paper .hr{border-top:1px dashed #bdbcb5;margin:12px 0}
.paper .l{display:flex;justify-content:space-between;gap:12px}.paper .l span:first-child{color:#5d6371}
.paper .big{font-size:15px;font-weight:700}.paper .ok{color:var(--accent);font-weight:700}
.paper .it{display:grid;grid-template-columns:22px minmax(0,1fr) auto;gap:6px}.paper .it .m{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.paper .sub{color:#8a909c;font-size:11.5px}
.panel h3{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--faint);margin:0 0 10px;font-weight:700}
.fin{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1px;background:var(--line);border-radius:12px;overflow:hidden;border:1px solid var(--line)}
.fin>div{background:#fff;padding:14px 16px}.fin .v{font-size:24px;font-weight:750;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.fin .k{font-size:12px;color:var(--muted);margin-bottom:4px;text-transform:uppercase;letter-spacing:.06em;font-weight:650}
.hashes code{font-size:11.5px;word-break:break-all;background:none;padding:0}
@media(max-width:860px){.rc{grid-template-columns:1fr}}`;

export function receiptHtml(r, { verification = null, personName = null, teamName = null, company = "" } = {}) {
  const t = r.totals, o = r.outcome;
  const ok = verification?.valid;
  const lines = r.lines.slice(0, 40);
  const paper = `<div class="paper" id="paper">
<div class="c"><img src="/brand/wastezero-mark.svg" alt="" width="30" height="30"></div>
<h4>AI COST RECEIPT</h4><div class="c sub">${e(company)}</div>
<div class="hr"></div>
<div class="l"><span>Receipt</span><span>${e(r.id || "draft")}</span></div>
<div class="l"><span>Issued</span><span>${e(when(r.issuedAt))}</span></div>
<div class="l"><span>Task</span><span>${e(r.taskId)}</span></div>
<div class="l"><span>Function</span><span>${e(r.taskType || "–")}</span></div>
${r.feature ? `<div class="l"><span>Feature</span><span>${e(r.feature)}</span></div>` : ""}
${teamName ? `<div class="l"><span>Cost centre</span><span>${e(teamName)}</span></div>` : ""}
${personName ? `<div class="l"><span>Person</span><span>${e(personName)}</span></div>` : ""}
${r.customer ? `<div class="l"><span>Customer</span><span>${e(r.customer)}</span></div>` : ""}
<div class="hr"></div>
${lines.map((l) => `<div class="it"><span>${l.n}</span><span class="m">${e(l.servedModel || l.requestedModel || "?")}${l.method ? `<div class="sub">${e(l.method)}</div>` : ""}</span><span>${usd(l.actualUsd)}</span></div>`).join("")}
${r.lines.length > lines.length ? `<div class="sub c">+ ${r.lines.length - lines.length} more calls</div>` : ""}
<div class="hr"></div>
<div class="l"><span>Without WasteZero</span><span>${usd(t.baselineUsd)}</span></div>
<div class="l"><span>Verified saving</span><span class="ok">−${usd(t.verifiedSavingUsd)}</span></div>
<div class="l big"><span style="color:#14161b">AI COST</span><span>${usd(t.actualUsd)}</span></div>
${t.excludedFromSavingsUsd > 0 ? `<div class="sub">Not counted as savings (budget limit): ${usd(t.excludedFromSavingsUsd)}</div>` : ""}
<div class="hr"></div>
<div class="l"><span>Outcome</span><span>${o.reported ? (o.success ? '<span class="ok">SUCCESS</span>' : "NOT RESOLVED") : "not reported"}</span></div>
${o.valueUsd != null ? `<div class="l"><span>Value</span><span>${usd(o.valueUsd, 2)}</span></div>` : ""}
${r.economics?.returnOnAiSpend != null ? `<div class="l"><span>Return on AI spend</span><span>${r.economics.returnOnAiSpend}×</span></div>` : ""}
<div class="l"><span>Calls · time</span><span>${r.calls} · ${dur(r.durationMs)}</span></div>
<div class="hr"></div>
<div class="c sub">${r.hash ? `SHA-256 ${e(r.hash.slice(0, 16))}…` : "Draft: not sealed yet"}</div>
<div class="c" style="margin-top:6px">${verification ? (ok ? '<span class="ok">✓ VERIFIED</span>' : '<span style="color:#b42318;font-weight:700">✗ FAILED VERIFICATION</span>') : ""}</div>
</div>`;

  const panels = `<div style="display:flex;flex-direction:column;gap:16px;min-width:0">
<div class="card panel"><h3>Outcome</h3>
${o.reported ? `<p style="margin:0"><span class="tag ${o.success ? "" : "bad"}">${o.success ? "Succeeded" : "Not resolved"}</span> <span class="small muted">reported ${e(when(o.reportedAt))}</span></p>
${o.humanMinutesSaved ? `<p class="small" style="margin:8px 0 0">${o.humanMinutesSaved} minutes of human work saved${o.note ? ` · ${e(o.note)}` : ""}</p>` : o.note ? `<p class="small" style="margin:8px 0 0">${e(o.note)}</p>` : ""}`
  : '<p class="small muted" style="margin:0">Not reported. Send <code>POST /v1/outcomes</code> with this task id to record whether it succeeded and what it was worth.</p>'}</div>
<div class="panel"><h3 style="margin-left:2px">Financial summary</h3><div class="fin">
<div><div class="k">AI cost</div><div class="v">${usd(t.actualUsd)}</div></div>
<div><div class="k">Without WasteZero</div><div class="v" style="color:var(--muted)">${usd(t.baselineUsd)}</div></div>
<div><div class="k">Verified saving</div><div class="v" style="color:var(--accent)">${usd(t.verifiedSavingUsd)}</div><div class="small muted">${pct(t.savingPct)} of the cost${r.methods.length ? ` · ${e(r.methods.join(", "))}` : ""}</div></div>
<div><div class="k">Value created</div><div class="v">${o.valueUsd != null ? usd(o.valueUsd, 2) : "–"}</div>${r.economics ? `<div class="small muted">net ${usd(r.economics.netValueUsd, 2)}${r.economics.returnOnAiSpend != null ? ` · ${r.economics.returnOnAiSpend}× return` : ""}</div>` : ""}</div>
</div></div>
<div class="card panel"><h3>Quality evidence</h3>${r.quality.length ? r.quality.map((q) => `<p class="small" style="margin:0 0 8px"><strong>${e(q.change)}</strong><br>Tested on ${q.testedSamples} of your real requests: ${pct(q.testPassRate)} acceptable. Live spot-checks: ${q.liveChecks}${q.livePassRate != null ? `, ${pct(q.livePassRate)} acceptable` : ""}. ${q.autoRollback ? "Rolls back by itself if quality slips." : ""}</p>`).join("")
  : '<p class="small muted" style="margin:0">No model switch on this task: the answers came from the model you asked for.</p>'}</div>
<div class="card panel"><h3>Calls</h3><div class="table-wrap"><table><tr><th>#</th><th>Model</th><th>Tokens in / out</th><th>Cost</th><th>Without</th><th>Saving</th></tr>
${r.lines.slice(0, 60).map((l) => `<tr><td>${l.n}</td><td>${e(l.servedModel || "?")}${l.servedModel !== l.requestedModel && l.requestedModel ? `<div class="tiny muted">asked for ${e(l.requestedModel)}</div>` : ""}</td><td class="num">${(l.promptTokens || 0).toLocaleString()}${l.cachedTokens ? ` <span class="tiny muted">(${l.cachedTokens.toLocaleString()} cached)</span>` : ""} / ${(l.completionTokens || 0).toLocaleString()}</td><td>${usd(l.actualUsd)}</td><td class="muted">${usd(l.baselineUsd)}</td><td style="color:var(--accent)">${l.savingUsd ? usd(l.savingUsd) : "–"}</td></tr>`).join("")}</table></div></div>
<div class="card panel hashes"><h3>Audit trail</h3>
${r.hash ? `<p class="small" style="margin:0 0 6px">Receipt <strong>#${r.seq}</strong> in this account's chain. ${verification ? (ok ? '<span class="tag">Intact</span> Hash, signature and link to the previous receipt all check out.' : '<span class="tag bad">Altered</span> This receipt or its link to the previous one doesn\'t match.') : ""}</p>
<p class="tiny muted" style="margin:0">This receipt <code>${e(r.hash)}</code><br>Previous receipt <code>${e(r.prevHash || "none (first receipt)")}</code></p>`
  : '<p class="small muted" style="margin:0">Draft. It is sealed (hashed, signed and chained to the previous receipt) when the outcome is reported, or after a day without one.</p>'}
<p class="tiny muted" style="margin:8px 0 0">Prompts and answers are never stored or shown: only models, token counts, costs and the outcome.</p></div>
</div>`;
  return `<style>${RECEIPT_CSS}</style><div class="rc">${paper}${panels}</div>`;
}
