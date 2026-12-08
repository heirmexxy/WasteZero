/* WasteZero dashboard: the Agent runs tab (execution trees). Plain browser script. */
(function () {
  "use strict";
  const money = (n) => (n == null ? "–" : "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: Math.abs(n) < 1 ? 3 : 2, maximumFractionDigits: Math.abs(n) < 1 ? 3 : 2 }));
  const dur = (ms) => (ms < 1000 ? ms + " ms" : ms < 60000 ? (ms / 1000).toFixed(1) + " s" : ms < 3600000 ? Math.round(ms / 60000) + " min" : (ms / 3600000).toFixed(1) + " h");
  const SEV = { high: "bad", medium: "warn", low: "grey" };
  const KIND = { tool_loop: "Failing-tool loop", repeated_call: "Repeated call", context_growth: "Growing context", hot_step: "Costliest step", errors: "Errors", injection: "Prompt injection", rereading: "Re-reading" };

  window.WZRuns = async function (h) {
    const { view, api, esc, table, when } = h;
    const base = location.origin;
    const open = location.hash.startsWith("#runs/") ? decodeURIComponent(location.hash.slice(6)) : null;
    if (open) return detail(open);

    async function list() {
      const r = await api("/runs?days=7");
      if (!r.total) {
        view.innerHTML = `<div class="card"><div class="eyebrow">Get started</div><h3 style="margin-top:6px">See every step your agents take, and what each one costs</h3>
<p class="small muted">Give each agent run a task id, and each step a span. WasteZero draws the tree (orchestrator, sub-agents, tool calls), costs every step, and flags loops, repeated calls and runaway context.</p>
<pre>curl ${esc(base)}/v1/chat/completions -H "Authorization: Bearer wz_..." \\
  -H "X-WasteZero-Task: run-1842" -H "X-WasteZero-Task-Type: market-research" \\
  -H "X-WasteZero-Span: research-2" -H "X-WasteZero-Parent-Span: plan-1" \\
  -H "X-WasteZero-Agent: researcher" -H "X-WasteZero-Step: Search sources" \\
  -d '{"model":"wz/balanced","messages":[...]}'</pre>
<p class="small muted">Tool calls are picked up from the requests themselves. Only names and counts are kept, never arguments, prompts or answers.</p></div>`;
        return;
      }
      let html = `<div class="grid4">
<div class="card kpi"><div class="stat">${r.total.toLocaleString()}</div><div class="small muted">agent runs, last ${r.days} days</div></div>
<div class="card kpi"><div class="stat">${money(r.costUsd)}</div><div class="small muted">spent on them</div></div>
<div class="card kpi"><div class="stat">${r.flagged.toLocaleString()}</div><div class="small muted">runs with a problem</div></div>
<div class="card kpi"><div class="stat">${money(r.wasteUsd)}</div><div class="small muted">spent on loops and repeats</div></div></div>`;
      const flagged = r.runs.filter((x) => x.anomalies);
      const row = (x) => [["Run", (x) => `<a href="#runs/${encodeURIComponent(x.taskId)}" data-run="${esc(x.taskId)}"><strong>${esc(x.taskId)}</strong></a><div class="tiny muted">${esc(x.taskType || "")} · ${when(x.startedAt)}</div>`],
        ["Shape", (x) => `<span class="small">${x.steps} steps · ${x.agents.length || 1} agent${x.agents.length > 1 ? "s" : ""} · ${x.toolCalls} tool calls</span>`],
        ["Time", (x) => dur(x.durationMs)], ["Cost", (x) => `<strong>${money(x.costUsd)}</strong>`],
        ["", (x) => (x.anomalies ? `<span class="tag ${SEV[x.worst]}">${x.anomalies} issue${x.anomalies > 1 ? "s" : ""}</span>${x.wasteUsd ? ` <span class="tiny muted">${money(x.wasteUsd)} wasted</span>` : ""}` : '<span class="tag">Clean</span>')]];
      if (flagged.length) html += `<h2 style="margin-top:24px">Needs a look</h2>${table(flagged.slice(0, 10), row())}`;
      html += `<h2 style="margin-top:24px">All runs</h2>${table(r.runs.slice(0, 60), row())}`;
      view.innerHTML = html;
      view.querySelectorAll("[data-run]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); history.replaceState(null, "", "#runs/" + encodeURIComponent(a.dataset.run)); detail(a.dataset.run); }));
    }

    async function detail(id) {
      view.innerHTML = '<p class="muted">Loading…</p>';
      const t = await api("/runs/" + encodeURIComponent(id));
      const flat = [];
      const walk = (n) => { flat.push(n); n.children.forEach(walk); };
      t.tree.forEach(walk);
      const maxCost = Math.max(...flat.map((n) => n.totalCostUsd), 1e-9);
      const span = Math.max(t.durationMs, 1);
      let html = `<p class="small"><a href="#runs" id="back">← All agent runs</a></p>
<div class="card"><div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px"><div><div class="eyebrow">${esc(t.taskType || "Agent run")}</div><h2 style="margin:4px 0 2px">${esc(t.taskId)}</h2>
<p class="small muted" style="margin:0">${when(t.startedAt)} · ${dur(t.durationMs)} · ${t.calls} calls · ${t.steps} steps · ${t.depth} level${t.depth > 1 ? "s" : ""} deep${t.agents.length ? " · agents: " + t.agents.map(esc).join(", ") : ""}</p></div>
<div style="text-align:right"><div class="stat">${money(t.costUsd)}</div><div class="tiny muted">${t.wasteUsd > 0 ? '<span class="err">about ' + money(t.wasteUsd) + " spent on problems</span> · " : ""}${t.savedUsd > 0 ? money(t.savedUsd) + " saved by WasteZero · " : ""}${t.tokens.toLocaleString()} tokens</div></div></div></div>`;
      if (t.anomalies.length) html += t.anomalies.map((a) => `<div class="notice ${a.severity === "high" ? "bad" : "warn"}"><span class="tag ${SEV[a.severity]}">${esc(KIND[a.kind] || a.kind)}</span> <strong>${esc(a.label)}</strong>: ${esc(a.text)}${a.wasteUsd ? ` <span class="small">Cost about ${money(a.wasteUsd)}.</span>` : ""}</div>`).join("");
      else html += `<div class="notice good">No loops, repeats or runaway context found in this run.</div>`;
      if (flat.length <= 40) html += `<div class="card" style="margin-top:16px;overflow-x:auto"><h3>Flow</h3>${flow(t.tree, flat, maxCost)}</div>`;
      html += `<div class="card" style="margin-top:16px"><h3>Steps and timing</h3><p class="tiny muted" style="margin-top:0">Bars show when each step ran within the run. Cost includes the step's sub-steps. Tap a step for its calls.</p><div class="wf">` +
        flat.map((n, i) => `<div class="wf-row${n.flags.length ? " flagged" : ""}" data-i="${i}">
<div class="wf-name" style="padding-left:${n.depth * 16}px">${n.depth ? '<span class="muted">└</span> ' : ""}<strong>${esc(n.label)}</strong>${n.agent && n.agent !== n.label ? ` <span class="tiny muted">${esc(n.agent)}</span>` : ""}${Object.keys(n.tools).length ? `<div class="tiny muted">🔧 ${Object.entries(n.tools).map(([k, v]) => esc(k) + (v > 1 ? " ×" + v : "")).join(", ")}${n.toolErrors ? ` · <span class="err">${n.toolErrors} failed</span>` : ""}</div>` : ""}</div>
<div class="wf-bar"><span style="left:${(n.startMs / span) * 100}%;width:${Math.max(0.8, ((n.endMs - n.startMs) / span) * 100)}%" class="${n.flags.length ? "hot" : ""}"></span></div>
<div class="wf-cost">${money(n.totalCostUsd)}<div class="tiny muted">${n.calls} call${n.calls === 1 ? "" : "s"}</div></div></div>
<div class="wf-calls" id="calls-${i}" hidden>${table(n.callList, [["When", (c) => `<span class="tiny">${new Date(c.at).toLocaleTimeString()}</span>`], ["Model", (c) => `<span class="small">${esc(c.model || "–")}</span>`], ["Tokens in / out", (c) => `<span class="small">${c.promptTokens.toLocaleString()} / ${c.completionTokens.toLocaleString()}</span>`],
          ["Tools asked for", (c) => `<span class="small">${c.toolCalls.map(esc).join(", ") || "–"}${c.toolErrors ? ' <span class="err">· fed ' + c.toolErrors + " error" + (c.toolErrors > 1 ? "s" : "") + "</span>" : ""}</span>`], ["Time", (c) => dur(c.latencyMs)], ["Cost", (c) => money(c.costUsd) + (c.savedUsd > 0 ? `<div class="tiny muted">saved ${money(c.savedUsd)}</div>` : "")]])}</div>`).join("") + `</div></div>`;
      html += `<p class="tiny muted">Also available from the API: <code>GET /v1/tasks/${esc(t.taskId)}/trace</code></p>`;
      view.innerHTML = html;
      document.getElementById("back").onclick = (e) => { e.preventDefault(); history.replaceState(null, "", "#runs"); list(); };
      view.querySelectorAll(".wf-row").forEach((r) => (r.onclick = () => { const c = document.getElementById("calls-" + r.dataset.i); c.hidden = !c.hidden; }));
      view.querySelectorAll("[data-node]").forEach((g) => (g.onclick = () => { const r = view.querySelector('.wf-row[data-i="' + g.dataset.node + '"]'); r.scrollIntoView({ behavior: "smooth", block: "center" }); r.click(); }));
    }

    // Left-to-right tree: one column per level, leaves stacked; node colour by cost, red ring if flagged.
    function flow(roots, flat, maxCost) {
      const W = 190, H = 54, GX = 56, GY = 14;
      let y = 0; const pos = new Map();
      const place = (n) => {
        if (!n.children.length) { pos.set(n, { x: n.depth * (W + GX), y }); y += H + GY; }
        else { n.children.forEach(place); const ys = n.children.map((c) => pos.get(c).y); pos.set(n, { x: n.depth * (W + GX), y: (Math.min(...ys) + Math.max(...ys)) / 2 }); }
      };
      roots.forEach(place);
      const width = Math.max(...flat.map((n) => pos.get(n).x)) + W + 4, height = Math.max(y - GY, H) + 4;
      const heat = (c) => { const k = Math.sqrt(c / maxCost); return `rgba(16,122,87,${0.08 + k * 0.5})`; };
      let edges = "", boxes = "";
      flat.forEach((n, i) => {
        const p = pos.get(n);
        for (const c of n.children) { const q = pos.get(c); const x1 = p.x + W, y1 = p.y + H / 2, x2 = q.x, y2 = q.y + H / 2, mx = (x1 + x2) / 2;
          edges += `<path d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="#b8c2bd" stroke-width="1.5"/>`; }
        const tools = Object.values(n.tools).reduce((a, b) => a + b, 0);
        boxes += `<g data-node="${i}" style="cursor:pointer"><rect x="${p.x + 1}" y="${p.y + 1}" width="${W - 2}" height="${H - 2}" rx="10" fill="${heat(n.totalCostUsd)}" stroke="${n.flags.length ? "#c2410c" : "#cfd6d2"}" stroke-width="${n.flags.length ? 2 : 1}"/>
<text x="${p.x + 12}" y="${p.y + 21}" font-size="13" font-weight="600" fill="#14161b">${esc(n.label.length > 22 ? n.label.slice(0, 21) + "…" : n.label)}</text>
<text x="${p.x + 12}" y="${p.y + 40}" font-size="11.5" fill="#55605b">${esc(money(n.totalCostUsd))} · ${n.calls} call${n.calls === 1 ? "" : "s"}${tools ? " · " + tools + " tool" + (tools > 1 ? "s" : "") : ""}</text>${n.flags.length ? `<circle cx="${p.x + W - 14}" cy="${p.y + 14}" r="5" fill="#c2410c"/>` : ""}</g>`;
      });
      return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="max-width:none;font-family:inherit" role="img" aria-label="Agent execution tree">${edges}${boxes}</svg>`;
    }

    return list();
  };
})();
