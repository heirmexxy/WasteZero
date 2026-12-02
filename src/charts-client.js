/* WasteZero dashboard: small SVG charts (no libraries) and the Overview screen. Plain browser script. */
(function () {
  "use strict";
  const C = { ink: "#14161b", green: "#0b7a53", mint: "#3ddc97", grey: "#c9c8c1", soft: "#f3f3ee", muted: "#8a909c", amber: "#f2b705", blue: "#2f5bd3" };
  const PALETTE = ["#0b7a53", "#3ddc97", "#2f5bd3", "#f2b705", "#8a909c", "#14161b"];
  const fmt = (n) => (n >= 1000 ? "$" + (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : "$" + Math.round(n));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /** Two-series area chart: what it would have cost (grey line) vs what was spent (green area). */
  function area(days, { w = 720, h = 240, a = "withoutUsd", b = "spendUsd" } = {}) {
    const pad = { l: 44, r: 10, t: 12, b: 26 };
    const max = Math.max(1, ...days.map((d) => Math.max(d[a], d[b]))) * 1.1;
    const x = (i) => pad.l + (i * (w - pad.l - pad.r)) / Math.max(1, days.length - 1);
    const y = (v) => pad.t + (h - pad.t - pad.b) * (1 - v / max);
    const line = (k) => days.map((d, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(d[k]).toFixed(1)).join(" ");
    const areaPath = line(b) + ` L${x(days.length - 1).toFixed(1)} ${y(0)} L${x(0).toFixed(1)} ${y(0)} Z`;
    const savedPath = line(a) + " " + days.slice().reverse().map((d, j) => "L" + x(days.length - 1 - j).toFixed(1) + " " + y(d[b]).toFixed(1)).join(" ") + " Z";
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => max * t / 1.1);
    const grid = ticks.map((v) => `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="#ecebe6"/><text x="${pad.l - 8}" y="${y(v) + 4}" font-size="11" text-anchor="end" fill="${C.muted}">${fmt(v)}</text>`).join("");
    const labels = days.map((d, i) => ((i % 7 === 0 && i < days.length - 4) || i === days.length - 1 ? `<text x="${x(i)}" y="${h - 6}" font-size="11" text-anchor="${i === days.length - 1 ? "end" : "middle"}" fill="${C.muted}">${new Date(d.date + "T00:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })}</text>` : "")).join("");
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Spend with and without WasteZero">${grid}
<defs><linearGradient id="gA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.green}" stop-opacity=".28"/><stop offset="1" stop-color="${C.green}" stop-opacity=".02"/></linearGradient>
<pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="${C.mint}" stroke-width="2" stroke-opacity=".55"/></pattern></defs>
<path d="${savedPath}" fill="url(#hatch)"/><path d="${areaPath}" fill="url(#gA)"/>
<path d="${line(a)}" fill="none" stroke="${C.grey}" stroke-width="2" stroke-dasharray="5 4"/><path d="${line(b)}" fill="none" stroke="${C.green}" stroke-width="2.4"/>${labels}</svg>`;
  }

  /** Donut with a total in the middle. parts: [{label, value}] */
  function donut(parts, { size = 180, center = "", sub = "" } = {}) {
    const total = parts.reduce((s, p) => s + p.value, 0) || 1;
    const r = size / 2 - 14, cx = size / 2, cy = size / 2, circ = 2 * Math.PI * r;
    let off = 0;
    const arcs = parts.map((p, i) => {
      const len = (p.value / total) * circ;
      const s = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${PALETTE[i % PALETTE.length]}" stroke-width="22" stroke-dasharray="${Math.max(0, len - 2)} ${circ}" stroke-dashoffset="${-off}" transform="rotate(-90 ${cx} ${cy})"/>`;
      off += len; return s;
    }).join("");
    return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C.soft}" stroke-width="22"/>${arcs}
<text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="20" font-weight="750" fill="${C.ink}">${esc(center)}</text><text x="${cx}" y="${cy + 17}" text-anchor="middle" font-size="11.5" fill="${C.muted}">${esc(sub)}</text></svg>`;
  }
  const legend = (parts, val) => '<div style="display:flex;flex-direction:column;gap:8px;min-width:0">' + parts.map((p, i) => `<div class="small" style="display:flex;gap:10px;align-items:center;justify-content:space-between"><span style="display:flex;align-items:center;gap:8px;min-width:0"><i style="width:10px;height:10px;border-radius:3px;background:${PALETTE[i % PALETTE.length]};flex:none"></i><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.label)}</span></span><strong class="num">${val(p)}</strong></div>`).join("") + "</div>";

  /** Horizontal bars. rows: [{label, value, note}] */
  function bars(rows, val) {
    const max = Math.max(1e-9, ...rows.map((r) => r.value));
    return '<div class="bars">' + rows.map((r) => `<div class="b"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.label)}">${esc(r.label)}</span><div class="track"><div class="fill" style="width:${Math.max(2, (r.value / max) * 100).toFixed(1)}%"></div></div><span class="num">${val(r)}</span></div>`).join("") + "</div>";
  }

  /** Spark line for KPI tiles. */
  function spark(values, { w = 120, h = 32, color = C.green } = {}) {
    const max = Math.max(1e-9, ...values), min = Math.min(...values);
    const pts = values.map((v, i) => `${(i * w / Math.max(1, values.length - 1)).toFixed(1)},${(h - 3 - ((v - min) / Math.max(1e-9, max - min)) * (h - 6)).toFixed(1)}`).join(" ");
    return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  }

  window.WZCharts = { area, donut, legend, bars, spark, PALETTE };

  // ------------------------------------------------------------ Overview screen
  window.WZOverview = function (h, o) {
    const { view, usd, table, when, tab } = h;
    const m = o.month, f = o.forecast, cap = o.budgets.monthlyUsd;
    const rate = m.withoutWasteZeroUsd > 0 ? m.savingsUsd / m.withoutWasteZeroUsd : 0;
    const d = o.daily || [];
    const last7 = d.slice(-7).reduce((s, x) => s + x.spendUsd, 0), prev7 = d.slice(-14, -7).reduce((s, x) => s + x.spendUsd, 0);
    const wow = prev7 > 0 ? (last7 - prev7) / prev7 : null;
    let html = "";

    if (!o.firstRequestAt) {
      html += `<div class="card" style="margin-bottom:16px"><div class="eyebrow">Get started</div><h3 style="margin-top:6px">Three steps to your first saving</h3>
<ol class="steps-list"><li class="done"><span class="n">✓</span><div><strong>Account created</strong><div class="small muted">Your first API key is under API keys.</div></div></li>
<li class="now"><span class="n">2</span><div><strong>Send your first request through WasteZero</strong><div class="small muted">Change your SDK's base URL. Nothing about your traffic changes yet. <a href="#setup" data-go="setup">Show me how</a></div></div></li>
<li><span class="n">3</span><div><strong>Approve your first saving</strong><div class="small muted">Within a day or two of traffic, WasteZero proposes changes and tests them on your real requests.</div></div></li></ol>
<p class="small muted" style="margin:10px 0 0">Waiting for your first request… this page updates by itself. Want to see it with data first? <a href="/demo">Open the live demo</a>.</p></div>`;
    }
    if (o.demo) html += `<div class="card tour" style="margin-bottom:16px"><div class="eyebrow">Try it: this copy is yours</div><h3 style="margin-top:6px">Five things to do in two minutes</h3>
<div class="tour-grid">${[["approvals", "approve", "Approve a saving", "WasteZero found cheaper ways to run two features. Say yes."],
      ["security", "shield", "Restart a stopped agent", "A runaway session hit its limit. Look at why, then resume it."],
      ["runs", "spark", "Find a looping agent", "Open a flagged run and see the step that kept retrying."],
      ["wallet", "coins", "Top up the wallet", "Add funds and change which model each feature uses."],
      ["receipts", "receipt", "Read a cost receipt", "What one task cost, what it achieved, sealed so it can't be edited."]]
      .map(([t, ic, title, sub], i) => `<a href="#${t}" data-go="${t}" class="tour-step"><span class="n">${i + 1}</span><span><strong>${title}</strong><span class="tiny muted" style="display:block">${sub}</span></span></a>`).join("")}</div></div>`;
    if (o.paused) html += `<div class="notice"><strong>Traffic is paused:</strong> ${h.esc(o.paused.reason)}</div>`;
    if (o.pendingApprovals) html += `<div class="notice info"><strong>${o.pendingApprovals} change${o.pendingApprovals > 1 ? "s" : ""} waiting for you.</strong> <a href="#approvals" data-go="approvals">Review</a></div>`;

    const kpi = (value, label, extra = "", sp = "") => `<div class="card kpi"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px"><div class="stat">${value}</div>${sp}</div><div class="label">${label}</div>${extra}</div>`;
    html += '<div class="grid4">' +
      kpi(usd(m.spendUsd, 0), "AI spend this month", wow != null ? `<div class="delta ${wow > 0 ? "down" : "up"}">${wow > 0 ? "▲" : "▼"} ${Math.abs(Math.round(wow * 100))}% vs last week</div>` : "", d.length ? spark(d.map((x) => x.spendUsd), { color: "#14161b" }) : "") +
      kpi(usd(m.savingsUsd, 0), "saved this month", `<div class="delta up">${Math.round(rate * 100)}% of what it would have cost</div>`, d.length ? spark(d.map((x) => x.savingsUsd)) : "") +
      kpi(f.projectedUsd != null ? usd(f.projectedUsd, 0) : "–", "forecast for the month", cap ? `<div class="delta ${f.projectedUsd > cap ? "down" : "up"}">${f.projectedUsd > cap ? "above" : "within"} the ${usd(cap, 0)} budget</div>` : "") +
      kpi(m.requests.toLocaleString(), "requests this month", `<div class="delta" style="color:var(--muted)">${m.blocked} stopped by your protection</div>`) +
      "</div>";

    if (d.some((x) => x.withoutUsd > 0)) {
      const saved30 = d.reduce((s, x) => s + x.savingsUsd, 0), spend30 = d.reduce((s, x) => s + x.spendUsd, 0);
      html += `<div class="card" style="margin-top:16px"><div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;align-items:flex-end"><div><h3 style="margin:0">Spend with and without WasteZero</h3><p class="small muted" style="margin:2px 0 0">Last 30 days · ${usd(spend30, 0)} spent · ${usd(saved30, 0)} saved</p></div>
<div class="legend"><span><i style="background:#0b7a53"></i>What you paid</span><span><i style="background:#c9c8c1"></i>Without WasteZero</span><span><i style="background:#3ddc97;opacity:.6"></i>Saved</span></div></div>
<div style="margin-top:10px">${area(d)}</div></div>`;
    }

    const methods = o.bySavingsMethod || [];
    const feats = (o.byTag || []).filter((x) => x.costUsd > 0);
    html += '<div class="grid2" style="margin-top:16px">';
    html += `<div class="card"><h3>How the savings were made</h3>${methods.length ? `<div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap;margin-top:8px">${donut(methods.map((x) => ({ label: x.label, value: x.savingsUsd })), { center: usd(m.savingsUsd, 0), sub: "this month" })}<div style="flex:1;min-width:180px">${legend(methods.map((x) => ({ label: x.label, value: x.savingsUsd })), (p) => usd(p.value, 0))}</div></div>` : '<p class="small muted">No savings yet. They appear here as soon as the first change goes live.</p>'}</div>`;
    html += `<div class="card"><h3>Where the money goes</h3><p class="small muted" style="margin:0 0 6px">By feature, this month</p>${feats.length ? bars(feats.map((x) => ({ label: x.name, value: x.costUsd })), (r) => usd(r.value, 0)) : '<p class="small muted">Send <code>X-WasteZero-Tag</code> with each request to see cost per feature.</p>'}</div>`;
    html += "</div>";

    html += '<div class="grid2" style="margin-top:16px">';
    html += `<div class="card"><h3>By model</h3>${table((o.byModel || []).slice(0, 6), [["Model", (r) => h.esc(r.name)], ["Calls", (r) => r.calls.toLocaleString()], ["Spend", (r) => usd(r.costUsd, 0)], ["Saved", (r) => usd(r.savingsUsd, 0)]])}</div>`;
    html += `<div class="card"><h3>By provider</h3>${(o.byProvider || []).length ? bars(o.byProvider.map((x) => ({ label: x.name, value: x.costUsd })), (r) => usd(r.value, 0)) : '<p class="small muted">Nothing yet.</p>'}
<p class="small muted" style="margin:14px 0 0">Today ${usd(o.todayUsd)}${o.overheadMsP50 != null ? ` · WasteZero added ${Math.round(o.overheadMsP50)} ms per request (median)` : ""}</p></div>`;
    html += "</div>";
    html += `<p class="small muted" style="margin-top:16px">Every request, its cost, what it would have cost and the saving: <a href="/app/api/statement.csv">download this month's statement (CSV)</a>.</p>`;
    view.innerHTML = html;
    view.querySelectorAll("[data-go]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); tab(a.dataset.go); }));
  };
})();
