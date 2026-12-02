/* WasteZero dashboard: the Receipts & outcomes tab. Plain browser script. */
(function () {
  "use strict";
  const money = (n, d) => (n == null ? "–" : "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: d ?? (Math.abs(n) < 1 ? 3 : 2), maximumFractionDigits: d ?? (Math.abs(n) < 1 ? 3 : 2) }));
  const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");

  window.WZReceipts = async function (h) {
    const { view, api, esc, table, when } = h;
    const base = location.origin;

    async function list() {
      const r = await api("/receipts");
      const u = r.unit;
      let html = "";
      if (!u.tasksTotal && !r.total) {
        html += `<div class="card"><div class="eyebrow">Get started</div><h3 style="margin-top:6px">Measure cost per successful outcome</h3>
<p class="small muted">Group the AI calls that make up one piece of work into a task, then tell WasteZero how it ended. Every finished task gets a sealed AI Cost Receipt, and you see cost per successful outcome for each kind of work.</p>
<ol class="steps-list"><li><span class="n">1</span><div><strong>Label each call with its task</strong><div class="small muted">Headers <code>X-WasteZero-Task: conv-8812</code> and <code>X-WasteZero-Task-Type: support-resolution</code>.</div></div></li>
<li><span class="n">2</span><div><strong>Report how it ended</strong><pre style="margin:8px 0 0">curl ${esc(base)}/v1/outcomes -H "Authorization: Bearer wz_..." \\
  -H "content-type: application/json" \\
  -d '{"task_id":"conv-8812","success":true,"value_usd":4.50,"human_minutes_saved":6}'</pre></div></li>
<li><span class="n">3</span><div><strong>Get the receipt</strong><div class="small muted">It's sealed straight away, and appears here and at <code>GET /v1/receipts</code>.</div></div></li></ol></div>`;
        view.innerHTML = html; return;
      }
      html += `<div class="card"><div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;align-items:flex-end"><div><h3 style="margin:0">Cost per successful outcome</h3><p class="small muted" style="margin:2px 0 0">Last ${u.days} days · ${u.tasksTotal.toLocaleString()} tasks</p></div></div>
<div style="margin-top:10px">${table(u.taskTypes, [
        ["Work", (x) => `<strong>${esc(x.taskType)}</strong><div class="tiny muted">${x.tasks.toLocaleString()} tasks · ${x.callsPerTask} calls each</div>`],
        ["Success", (x) => (x.successRate == null ? '<span class="muted small">not reported</span>' : pct(x.successRate))],
        ["Cost / task", (x) => money(x.costPerTaskUsd)],
        ["Cost / success", (x) => `<strong>${money(x.costPerSuccessUsd)}</strong>`],
        ["Value", (x) => (x.valueUsd ? money(x.valueUsd, 0) : "–")],
        ["Return", (x) => (x.returnOnAiSpend ? `<span class="tag">${x.returnOnAiSpend}×</span>` : "–")],
        ["Hours saved", (x) => (x.hoursSaved ? Math.round(x.hoursSaved).toLocaleString() : "–")]
      ])}</div></div>`;
      if (u.suggestions.length) html += u.suggestions.map((s) => `<div class="notice good"><strong>Cheaper way to the same result.</strong> ${esc(s.text)}</div>`).join("");
      const cps = u.taskTypes.filter((x) => x.costPerSuccessUsd != null);
      if (cps.length > 1 && window.WZCharts) html += `<div class="card" style="margin-top:16px"><h3>What one success costs</h3>${window.WZCharts.bars(cps.map((x) => ({ label: x.taskType, value: x.costPerSuccessUsd })), (b) => money(b.value))}</div>`;

      html += `<div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px;margin:28px 0 8px"><div><h2 style="margin:0">AI Cost Receipts</h2>
<p class="small muted" style="margin:4px 0 0">${r.total.toLocaleString()} sealed · ${r.chain.valid ? '<span class="tag">Chain intact</span> every receipt is unaltered and none are missing' : `<span class="tag bad">Chain broken</span> ${r.chain.broken.length} receipt(s) don't match`}</p></div>
<a class="btn sm alt" href="/app/api/receipts.csv?period=${new Date().toISOString().slice(0, 7)}">Export for accounting (CSV)</a></div>`;
      html += table(r.receipts.slice(0, 25), [
        ["Receipt", (x) => `<a href="#" data-rc="${esc(x.id)}"><strong>${esc(x.id)}</strong></a><div class="tiny muted">${esc(x.taskId)}</div>`],
        ["Work", (x) => esc(x.taskType || "–")],
        ["AI cost", (x) => money(x.totals.actualUsd)],
        ["Saved", (x) => (x.totals.verifiedSavingUsd ? `<span class="ok">${money(x.totals.verifiedSavingUsd)}</span>` : "–")],
        ["Outcome", (x) => (x.outcome.reported ? (x.outcome.success ? '<span class="tag">success</span>' : '<span class="tag bad">not resolved</span>') : '<span class="tag grey">not reported</span>')],
        ["Issued", (x) => `<span class="small">${when(x.issuedAt)}</span>`]
      ]);
      if (r.drafts.length) html += `<details style="margin-top:14px"><summary class="small">${r.drafts.length} task(s) still open (waiting for an outcome)</summary>${table(r.drafts, [["Task", (d) => esc(d.taskId)], ["Work", (d) => esc(d.taskType || "–")], ["Calls", (d) => d.calls], ["Cost so far", (d) => money(d.costUsd)], ["Last call", (d) => when(d.lastAt)]])}</details>`;
      view.innerHTML = html;
      view.querySelectorAll("[data-rc]").forEach((a) => (a.onclick = (ev) => { ev.preventDefault(); detail(a.dataset.rc); }));
    }

    async function detail(id) {
      view.innerHTML = '<p class="muted">Loading…</p>';
      const r = await api("/receipts/" + encodeURIComponent(id));
      view.innerHTML = `<div class="row" style="margin-top:0;justify-content:space-between"><button class="btn sm alt" id="back">← All receipts</button>
<span class="row" style="margin:0"><button class="btn sm alt" id="share">Copy share link for finance</button><button class="btn sm alt" onclick="print()">Print / PDF</button></span></div><div id="shareMsg" class="small"></div>${r.html}`;
      view.querySelector("#back").onclick = () => list();
      view.querySelector("#share").onclick = async () => {
        try { const s = await api("/receipts/" + encodeURIComponent(id) + "/share"); try { await navigator.clipboard.writeText(s.url); } catch {} view.querySelector("#shareMsg").innerHTML = `<p class="ok">Link copied. It shows this receipt read-only for 30 days: <code>${esc(s.url)}</code></p>`; } catch (e) { alert(e.message); }
      };
    }
    await list();
  };
})();
