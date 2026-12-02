import { randomBytes } from "node:crypto";
import { parseUsage, fetchOpenAIUsage, auditReport } from "./audit.js";
import { note } from "./operator.js";
import { escapeHtml, median, clientIp } from "./util.js";
import { DEFAULT_POLICY } from "./tenants.js";
import { layout, icon } from "./ui.js";

// Public website: landing page, free audit, public stats.
export const SITE_PATHS = new Set(["/", "/audit", "/stats"]);



const page = (title, body, desc = "", active = "") => layout(title, body, { desc, active });

function sendHtml(res, status, html) {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(html);
}
const sendJson = (res, status, obj) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
const money = (n) => "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: n < 100 ? 2 : 0, maximumFractionDigits: n < 100 ? 2 : 0 });

// Public stats, recomputed at most once a minute.
let statsCache = { at: 0, value: null };
export async function publicStats(ctx) {
  if (Date.now() - statsCache.at < 60_000 && statsCache.value) return statsCache.value;
  const events = await ctx.events.all();
  const overhead = events.slice(-5000).map((e) => e.overheadMs).filter((x) => Number.isFinite(x));
  const sorted = [...overhead].sort((a, b) => a - b);
  const value = {
    totalSavedUsd: Number(events.reduce((a, e) => a + (e.savingsUsd > 0 ? e.savingsUsd : 0), 0).toFixed(2)),
    requestsOptimized: events.filter((e) => e.optimization && e.status >= 200 && e.status < 300).length,
    requestsProtected: events.filter((e) => e.blocked).length,
    overheadMsP50: sorted.length ? median(sorted) : null,
    overheadMsP95: sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : null,
    customers: ctx.tenants.listCustomers().length
  };
  statsCache = { at: Date.now(), value };
  return value;
}

function landing(stats) {
  const pct = DEFAULT_POLICY.revenueSharePct;
  // Live numbers only once there is enough real customer traffic to mean something.
  const live = stats.requestsOptimized >= 1000 && stats.totalSavedUsd >= 100;
  const proof = live ? `<div class="grid3" style="margin-top:8px">
  <div class="card flat"><div class="stat">${money(stats.totalSavedUsd)}</div><div class="muted small">verified savings for customers so far</div></div>
  <div class="card flat"><div class="stat">${stats.requestsOptimized.toLocaleString()}</div><div class="muted small">requests made cheaper</div></div>
  ${stats.overheadMsP50 != null ? `<div class="card flat"><div class="stat">${Math.round(stats.overheadMsP50)} ms</div><div class="muted small">median delay added, measured on live traffic (p95 ${Math.round(stats.overheadMsP95)} ms)</div></div>` : ""}</div>` : "";
  const pillar = (ic, title, text, points) => `<div class="card"><span class="ic">${icon(ic)}</span><h3>${title}</h3><p class="muted small">${text}</p><ul class="check small">${points.map((x) => `<li>${x}</li>`).join("")}</ul></div>`;
  const step = (n, title, text) => `<div class="card flat"><span class="tag grey">Step ${n}</span><h3 style="margin-top:10px">${title}</h3><p class="muted small" style="margin:0">${text}</p></div>`;
  const faq = (q, a) => `<details><summary>${q}</summary><p>${a}</p></details>`;
  return layout("WasteZero: make every AI dollar work harder", `
<section class="hero" style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:44px;align-items:center;margin-top:24px">
<div>
<span class="eyebrow">${icon("spark", 15)} AI cost intelligence</span>
<h1>Make every AI dollar work harder.</h1>
<p class="lead">Know what your AI costs and what it delivers. WasteZero cuts the waste without hurting quality, and charges only from the savings it can prove.</p>
<div class="row"><a class="btn lg" href="/demo">Open the live demo ${icon("arrow", 17)}</a><a class="btn alt lg" href="/audit">Free waste audit</a></div>
<p class="small muted">The audit takes five minutes and never touches your traffic. Connecting is a one-line change.</p>
</div>
<a href="/demo" style="display:block;border-radius:16px;overflow:hidden;border:1px solid var(--line);box-shadow:var(--shadow-lg);background:#fff" aria-label="Open the live demo">
<img src="/brand/screen-overview.png" alt="The WasteZero dashboard: spend with and without WasteZero, savings by method, and cost by feature" style="display:block;width:100%;height:auto"></a>
</section>
<div class="row small muted" style="margin-top:28px;gap:8px 18px"><span class="faint">Works with</span>${["OpenAI", "Anthropic", "Google Gemini", "DeepSeek", "Kimi", "OpenRouter", "Claude Code", "Cursor"].map((x) => `<span style="font-weight:600;color:var(--ink2)">${x}</span>`).join('<span class="faint">·</span>')}</div>
${proof}

<h2 style="margin-top:64px">One place for what AI costs, what it does, and what it shouldn't cost</h2>
<div class="grid3">
${pillar("eye", "Know the cost", "Every request is priced and attributed as it happens.", ["Cost by feature, team, person and customer", "Profit per customer and per plan", "Forecasts and benchmarks against peers"])}
${pillar("cut", "Cut the waste", "Fixes are proven on your own traffic before they go live.", ["Cheaper models, only after quality tests pass", "Repeated answers reused, prompts cached", "Work that can wait runs at half price"])}
${pillar("shield", "Control the spend", "Stop surprises before they reach the invoice.", ["Budgets per team and employee", "Runaway agents paused in minutes", "Secrets and personal data kept out of prompts"])}
</div>

<h2>How it works</h2>
<div class="grid4">
${step(1, "Audit", "Upload a usage export. See your waste in dollars per month, with no code change.")}
${step(2, "Connect", "Point your SDK at WasteZero. Your traffic is unchanged; you just start to see it.")}
${step(3, "Prove", "Cheaper options are tested on your real requests. You see the results side by side.")}
${step(4, "Save", "You approve each change. It's watched constantly and rolls back by itself if quality slips.")}
</div>

<section id="calculator" class="card" style="margin-top:56px;padding:28px">
<div class="grid2" style="align-items:center;gap:32px">
<div><span class="eyebrow">Estimate</span><h2 style="margin-top:8px">What could you save?</h2>
<label for="cSpend">Monthly AI spend: <span id="cSpendV" class="num"></span></label><input type="range" id="cSpend" min="1000" max="500000" step="1000" value="25000">
<label for="cTop">Share spent on top-tier models (e.g. Opus, GPT-4o): <span id="cTopV"></span></label><input type="range" id="cTop" min="0" max="100" value="60">
<label for="cAgent">Share from agents and coding tools: <span id="cAgentV"></span></label><input type="range" id="cAgent" min="0" max="100" value="40">
<label for="cWait">Share of work that could wait a few hours (reports, evaluations): <span id="cWaitV"></span></label><input type="range" id="cWait" min="0" max="60" value="10">
</div>
<div class="card soft" style="padding:24px">
<div class="small muted">Typical savings for a profile like yours</div>
<div class="stat" id="cRange" style="font-size:38px;margin:6px 0"></div>
<div class="small muted">per month</div>
<div class="tiny muted" style="margin-top:16px">Where it comes from (upper estimate)</div><div class="bars" id="cParts" style="margin-top:6px"></div>
<p class="small" style="margin-top:14px">You keep <strong id="cKeep"></strong>; WasteZero's fee is ${pct}% of what's verified.</p>
<p class="tiny muted" style="margin:0">This is an estimate from typical results, not a promise. The free audit measures it from your own usage, and in production every saving is checked request by request.</p>
<div class="row" style="margin-bottom:0"><a class="btn" href="/audit">Get my measured number</a></div>
</div></div></section>

<section class="band">
<span class="eyebrow">WasteZero for Teams</span>
<h2 style="margin-top:8px">AI budgets for every employee, without slowing anyone down</h2>
<p class="muted" style="max-width:680px">Coding agents can cost thousands of dollars a month per engineer. Give each role a monthly budget, pool budgets by team, alert people and managers before the limit, and approve extra budget up the chain. Routine work moves to cheaper models automatically, so people stay under budget.</p>
<div class="row"><a class="btn good" href="/teams">See WasteZero for Teams</a><a class="btn alt" style="background:transparent;color:#fff;border-color:#3a3f4b" href="/pricing">$5 per active employee</a></div>
</section>

<h2>Built so finance can trust the number</h2>
<div class="grid2 two">
<div class="card"><h3>How a saving is counted</h3><p class="small muted">A saving is what the same request would have cost on the model you asked for, minus what it actually cost. Each one is listed in a statement you can download and check against your provider's bill.</p>
<p class="small muted" style="margin:0"><strong>Never counted:</strong> requests moved to a cheaper model because someone hit a budget, provider price cuts, or lower usage.</p></div>
<div class="card"><h3>Quality first</h3><p class="small muted" style="margin:0">A cheaper model is tested on a sample of your real requests before you're asked to approve it, and graded against your quality bar. Once live, it keeps being spot-checked and switches back automatically if quality drops.</p></div>
<div class="card"><h3>Your data and keys</h3><p class="small muted" style="margin:0">Prompts and answers are not stored. Keep your own provider key and your provider bills you directly, or store it with us encrypted. If WasteZero is ever unreachable, a fallback setting sends your app straight to the provider.</p></div>
<div class="card"><h3>Measured delay</h3><p class="small muted" style="margin:0">Every response reports the delay WasteZero added (in the <code>X-WasteZero-Overhead-Ms</code> header), so you can check it under your own load rather than take our word for it.</p></div>
</div>

<h2>Pricing that only works if we save you money</h2>
<div class="grid3">
<div class="card"><div class="stat">${pct}%</div><p class="muted small">of the savings we verify. Nothing if we save nothing.</p></div>
<div class="card"><div class="stat">$5</div><p class="muted small">per employee per month for WasteZero for Teams, only for people who used AI that month.</p></div>
<div class="card"><div class="stat">$0</div><p class="muted small">for the waste audit, observe-only mode and the live demo.</p></div>
</div>
<p class="small"><a href="/pricing">Full pricing</a></p>

<h2>Questions</h2>
<div class="faq">
${faq("Will switching models make our answers worse?", "Not without you seeing it first. Every cheaper option is tested on your own requests and you see the results side by side before approving. Live changes keep being checked and roll back by themselves if quality slips.")}
${faq("How much delay does WasteZero add?", "It's measured on every request and reported back to you in a response header, so you can check it under your own traffic.")}
${faq("Do you store our prompts?", "No. Prompts and answers pass through and are not stored. We keep costs, token counts and one-way fingerprints so repeats can be recognised.")}
${faq("Which providers work?", "OpenAI, Anthropic (including Claude Code), Google Gemini, DeepSeek, Kimi and anything on OpenRouter, each in its own API format, so your SDK doesn't change.")}
${faq("What does it cost if you don't save us anything?", "Nothing. The fee is a share of verified savings. WasteZero for Teams adds a small monthly fee per active employee if you use it.")}
</div>

<section class="card" style="margin-top:56px;padding:32px;text-align:center">
<h2 style="margin:0 0 8px">See it with real-looking data first</h2>
<p class="muted">Click around a sample company's dashboard. Nothing to install, no sign-up.</p>
<div class="row" style="justify-content:center;margin-bottom:0"><a class="btn lg" href="/demo">Open the live demo</a><a class="btn alt lg" href="/signup">Create a free account</a></div>
</section>
<style>@media(max-width:900px){.hero{grid-template-columns:1fr!important;gap:24px!important}}</style>
<script>
(function(){const $=(i)=>document.getElementById(i);const m=(n)=>"$"+Math.round(n).toLocaleString("en-US");
function calc(){const s=+$("cSpend").value,top=+$("cTop").value/100,ag=+$("cAgent").value/100,wt=+$("cWait").value/100;
$("cSpendV").textContent=m(s);$("cTopV").textContent=Math.round(top*100)+"%";$("cAgentV").textContent=Math.round(ag*100)+"%";$("cWaitV").textContent=Math.round(wt*100)+"%";
const parts=[["Cheaper models, after tests",top*0.14,top*0.28],["Prompt caching for agents",ag*0.08,ag*0.20],["Reused answers",0.01,0.04],["Half-price batch",wt*0.3,wt*0.45]];
let lo=parts.reduce((a,p)=>a+p[1],0),hi=parts.reduce((a,p)=>a+p[2],0);const cap=0.45;if(hi>cap){const k=cap/hi;hi=cap;lo=lo*k}
$("cRange").textContent=m(s*lo)+" – "+m(s*hi);$("cKeep").textContent=m(s*lo*${(100 - pct) / 100})+" – "+m(s*hi*${(100 - pct) / 100});
const mx=Math.max(...parts.map(p=>p[2]));$("cParts").innerHTML=parts.map(p=>'<div class="b"><span>'+p[0]+'</span><div class="track"><div class="fill" style="width:'+Math.max(2,p[2]/mx*100)+'%"></div></div><span class="num">'+m(s*p[2])+'</span></div>').join("");}
["cSpend","cTop","cAgent","cWait"].forEach(i=>$(i).oninput=calc);calc();})();
</script>`,
  { desc: "Know what your AI costs and what it delivers. WasteZero cuts the waste without hurting quality, and charges only from the savings it can prove.", active: "/" });
}

function auditForm(error = "") {
  return page("Free AI waste audit · WasteZero", `
<h1>Free AI waste audit</h1>
<p class="muted">See where your model spend leaks, in dollars per month. No code change, no proxy. Uses totals only; no prompts are read.</p>
${error ? `<p class="err">${escapeHtml(error)}</p>` : ""}
<form id="f">
<label>1. Your usage data</label>
<select id="source"><option value="upload">Upload a usage export (CSV or JSON)</option><option value="openai">Connect OpenAI (organisation admin key, read once, never stored)</option></select>
<div id="up"><input type="file" id="file" accept=".csv,.json,text/csv,application/json" style="margin-top:10px">
<p class="small muted">From the OpenAI dashboard: Usage → Export. Or any CSV with columns like <code>date, model, input_tokens, output_tokens, cached_tokens, requests</code>.</p></div>
<div id="oa" style="display:none"><input type="password" id="key" placeholder="sk-admin-..." autocomplete="off" style="margin-top:10px">
<p class="small muted">Used once to read the last 30 days of usage totals, then discarded. Create a read-only admin key and delete it afterwards if you prefer.</p></div>
<label for="email">2. Email (optional, to get the report and a follow-up)</label><input id="email" type="email" placeholder="you@company.com">
<div class="row"><button class="btn" type="submit" id="go">Run the audit</button></div>
<p id="msg" class="err"></p>
</form>
<script>
const $=(id)=>document.getElementById(id);
$("source").onchange=()=>{const o=$("source").value==="openai";$("oa").style.display=o?"block":"none";$("up").style.display=o?"none":"block";};
$("f").onsubmit=async(e)=>{e.preventDefault();$("msg").textContent="";$("go").disabled=true;$("go").textContent="Analysing...";
try{const body={source:$("source").value,email:$("email").value};
if(body.source==="upload"){const f=$("file").files[0];if(!f)throw new Error("Choose a file first");if(f.size>5e6)throw new Error("File is over 5 MB");body.content=await f.text();}
else{body.adminKey=$("key").value.trim();if(!body.adminKey)throw new Error("Paste an admin key first");}
const r=await fetch("/audit",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
const j=await r.json();if(!r.ok)throw new Error(j.error||"Something went wrong");location.href="/audit/"+j.id;}
catch(err){$("msg").textContent=err.message;$("go").disabled=false;$("go").textContent="Run the audit";}};
</script>`);
}

export function renderAudit(a) {
  const r = a.report;
  const fee = DEFAULT_POLICY.revenueSharePct / 100;
  const items = r.findings.map((f) => `<div class="finding"><span class="tag ${f.confidence === "estimated" ? "est" : ""}">${f.confidence}</span>
<h3 style="margin-top:6px">${escapeHtml(f.title)}</h3><p class="money">${money(f.monthlyUsd)} / month</p><p class="small">${escapeHtml(f.detail)}</p><p class="small muted">Fix: ${escapeHtml(f.fix)}</p></div>`).join("");
  return page("Your AI waste audit · WasteZero", `
<h1>${money(r.monthlyOpportunityUsd)} a month of possible savings</h1>
<p class="muted">From ${r.periodDays} days of usage (${r.rows.toLocaleString()} rows). Current spend: <strong>${money(r.monthlySpendUsd)} / month</strong>.
${r.monthlyOpportunityUsd > 0 ? ` You would keep ${money(r.monthlyOpportunityUsd * (1 - fee))} of it; WasteZero's fee would be ${money(r.monthlyOpportunityUsd * fee)}.` : ""}</p>
<p class="small muted">"Measured" findings come straight from your data. "Estimated" ones rest on the assumption stated in each. Some findings touch the same spend, so the headline combines them without counting any dollar twice; the findings listed below add up to more.</p>
${items || "<p>No clear waste found in totals. Repeated requests and loops only show up per request, so observe-only mode may still find savings.</p>"}
${r.unpricedModels.length ? `<p class="small muted">No price configured for: ${r.unpricedModels.map(escapeHtml).join(", ")}. Their spend is left out.</p>` : ""}
<h2>Not visible from totals</h2><p class="muted">${escapeHtml(r.notSeen)}</p>
<div class="row"><a class="btn" href="/signup">Start observe-only (free)</a><a class="btn alt" href="/audit">Run another audit</a></div>
<p class="small muted">Report ${escapeHtml(a.id)} · ${escapeHtml(a.createdAt.slice(0, 10))}. Keep this link private; anyone with it can see the report.</p>`);
}

const auditHits = new Map();
const limited = (ip) => {
  const now = Date.now();
  const list = (auditHits.get(ip) || []).filter((t) => now - t < 3600_000);
  if (list.length >= 10) return true;
  list.push(now); auditHits.set(ip, list); return false;
};

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > max) { reject(Object.assign(new Error("Upload is over 6 MB"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export async function handleSite(ctx, req, res, url) {
  const p = url.pathname, m = req.method;
  if (m === "GET" && p === "/") return sendHtml(res, 200, landing(await publicStats(ctx)));
  if (m === "GET" && p === "/stats") return sendJson(res, 200, await publicStats(ctx));
  if (m === "GET" && p === "/audit") return sendHtml(res, 200, auditForm());

  if (m === "POST" && p === "/audit") {
    if (limited(clientIp(req, ctx.config))) return sendJson(res, 429, { error: "Too many audits from this address. Try again in an hour." });
    let b;
    try { b = JSON.parse(await readBody(req, 6 * 1024 * 1024)); }
    catch (e) { return sendJson(res, e.status || 400, { error: e.status ? e.message : "Could not read the request" }); }
    let rows;
    try {
      if (b.source === "openai") rows = await fetchOpenAIUsage(ctx, String(b.adminKey || ""), { baseUrl: ctx.config.openaiAdminBaseUrl });
      else rows = parseUsage(b.content);
    } catch (e) { return sendJson(res, 400, { error: e.message }); }
    if (!rows.length) return sendJson(res, 400, { error: "No usage rows found. The file needs a model column and token counts." });
    const report = auditReport(rows, ctx.config);
    const email = typeof b.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email) ? b.email.toLowerCase() : "";
    const audit = { id: "a_" + randomBytes(9).toString("base64url"), createdAt: new Date().toISOString(), source: b.source === "openai" ? "openai" : "upload", email, report };
    await ctx.audits.add(audit);
    await note(ctx, { level: email ? "escalation" : "info", action: "audit", message: `Free audit${email ? ` by ${email}` : ""}: $${report.monthlySpendUsd}/month spend, $${report.monthlyOpportunityUsd}/month opportunity` });
    if (email) {
      const link = `${ctx.config.publicBaseUrl}/audit/${audit.id}`;
      await ctx.mailer.send({ kind: "audit", to: email, subject: `Your AI waste audit: ${money(report.monthlyOpportunityUsd)}/month`,
        text: `Your WasteZero audit found ${money(report.monthlyOpportunityUsd)} a month of possible savings on ${money(report.monthlySpendUsd)} of monthly spend. Full report: ${link}`,
        html: `<p>Your WasteZero audit found <strong>${money(report.monthlyOpportunityUsd)} a month</strong> of possible savings on ${money(report.monthlySpendUsd)} of monthly spend.</p><p><a href="${escapeHtml(link)}">Open the full report</a></p>` });
    }
    return sendJson(res, 201, { id: audit.id });
  }

  if (m === "GET" && p.startsWith("/audit/")) {
    const id = p.slice(7);
    const audit = /^a_[\w-]{6,40}$/.test(id) ? (await ctx.audits.query((a) => a.id === id, 1))[0] : null;
    if (!audit) return sendHtml(res, 404, page("Not found", "<p>That report was not found.</p>"));
    return sendHtml(res, 200, renderAudit(audit));
  }
  return null;
}
