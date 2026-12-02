/* WasteZero dashboard: the Wallet & models tab. Plain browser script. */
(function () {
  "use strict";
  const money = (n) => (n == null ? "–" : "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const ROW = "display:flex;align-items:center;gap:10px;margin:8px 0;flex-wrap:nowrap", IN = "flex:0 1 240px;min-width:0;margin:0", SEL = "flex:0 0 150px;width:150px;margin:0";
  const TYPES = { topup: "Top-up", topup_pending: "Top-up (pending)", topup_failed: "Top-up failed", adjustment: "Adjustment", refund: "Refund" };

  window.WZWallet = async function (h) {
    const { view, api, esc, table, when } = h;
    const base = location.origin;
    const w = await api("/wallet");
    const daily = w.usageByDay.map((d) => d.usd);
    const opts = (sel) => w.models.map((m) => `<option value="${esc(m.id)}"${m.id === sel ? " selected" : ""}>${esc(m.id)}</option>`).join("");

    let html = `<div class="grid3">
<div class="card kpi"><div class="stat">${money(w.balanceUsd)}</div><div class="small muted">prepaid balance${w.enabled ? "" : " · wallet off"}</div>${w.daysLeft != null ? `<div class="delta">About ${w.daysLeft} day${w.daysLeft === 1 ? "" : "s"} left at the current rate</div>` : ""}</div>
<div class="card kpi"><div class="stat">${money(w.used30dUsd)}</div><div class="small muted">used in the last 30 days</div>${daily.length > 1 && window.WZCharts ? window.WZCharts.spark(daily) : ""}</div>
<div class="card kpi"><div class="stat">${w.markupPct}%</div><div class="small muted">on top of provider list price</div><div class="delta">Covers payment fees and failover. Your own provider keys are never charged here.</div></div></div>`;

    html += `<div class="grid2" style="margin-top:16px"><div class="card"><h3>Top up</h3>
${w.cardPayments ? (w.hasCard ? `<div class="row"><input id="amt" type="number" min="${w.topUpMin}" max="${w.topUpMax}" step="1" value="100" style="max-width:140px"><button class="btn" id="topup">Add funds</button></div>
<p class="tiny muted">Charged to your saved card. Between $${w.topUpMin} and $${Number(w.topUpMax).toLocaleString()}.</p>` : `<p class="small">Add a payment card in <a href="#billing" data-go="billing">Billing</a> first.</p>`) : `<p class="small muted">Card payments aren't switched on for this WasteZero server yet.</p>`}
<div id="topmsg"></div></div>
<div class="card"><h3>Settings</h3>
<label class="check"><input type="checkbox" id="en"${w.enabled ? " checked" : ""}> Pay for managed models from this balance</label>
<label class="check"><input type="checkbox" id="auto"${w.autoTopUp.enabled ? " checked" : ""}> Auto top-up</label>
<div class="row small">Add <input id="autoAmt" type="number" value="${w.autoTopUp.amountUsd}" style="max-width:90px"> when the balance falls below <input id="autoBelow" type="number" value="${w.autoTopUp.belowUsd}" style="max-width:90px"></div>
<div class="row small">Email me below <input id="low" type="number" value="${w.lowAlertUsd}" style="max-width:90px"></div>
<button class="btn sm" id="save">Save</button> <span id="savemsg" class="small"></span></div></div>`;

    html += `<div class="card" style="margin-top:16px"><h3>Managed models: one key, every provider</h3>
<p class="small muted">Call these names with your WasteZero key and no provider key. WasteZero picks the cheapest healthy provider for each request and fails over automatically if one is down.</p>
${table(w.models, [["Model", (m) => `<code>${esc(m.id)}</code>`], ["Served by (cheapest first)", (m) => `<span class="small">${m.providers.map(esc).join(" · ")}</span>`]])}
<pre style="margin-top:10px">curl ${esc(base)}/v1/chat/completions -H "Authorization: Bearer wz_..." \\
  -H "content-type: application/json" -H "X-WasteZero-Tag: support-chat" \\
  -d '{"model":"wz/auto","messages":[{"role":"user","content":"Hi"}]}'</pre>
<h3 style="margin-top:18px">wz/auto: pick a model per feature</h3>
<p class="small muted">Requests to <code>wz/auto</code> use the model you set for their <code>X-WasteZero-Tag</code>. Anything else uses the default.</p>
<div id="autoRows">${[["*", w.autoModels["*"] || "wz/balanced"], ...Object.entries(w.autoModels).filter(([t]) => t !== "*")].map(([t, m]) =>
      `<div class="small auto-row" style="${ROW}"><input class="tagIn" value="${esc(t === "*" ? "" : t)}" placeholder="${t === "*" ? "Default (all other features)" : "feature tag"}" ${t === "*" ? "disabled" : ""} style="${IN}"> <span>→</span> <select class="modelIn" style="${SEL}">${opts(m)}</select></div>`).join("")}</div>
<button class="btn sm alt" id="addRow">Add a feature</button> <button class="btn sm" id="saveAuto">Save mapping</button> <span id="automsg" class="small"></span></div>`;

    if (w.usageByModel.length) html += `<div class="card" style="margin-top:16px"><h3>Where the balance went (30 days)</h3>${window.WZCharts ? window.WZCharts.bars(w.usageByModel.map((x) => ({ label: x.model, value: x.usd })), (b) => money(b.value)) : ""}</div>`;
    html += `<h2 style="margin-top:28px">Ledger</h2>${table(w.ledger, [["When", (e) => when(e.at)], ["What", (e) => esc(TYPES[e.type] || e.type) + (e.note ? `<div class="tiny muted">${esc(e.note)}</div>` : "")],
      ["Amount", (e) => `<span class="${e.amountUsd < 0 || e.type === "topup_failed" ? "muted" : ""}">${e.amountUsd >= 0 ? "+" : ""}${money(e.amountUsd)}</span>`], ["Balance after", (e) => (e.balanceUsd == null ? "–" : money(e.balanceUsd))]])}
<p class="tiny muted">Usage is deducted per request and shown in Overview and the event log. Usage paid from this balance never appears again on your monthly invoice.</p>`;
    view.innerHTML = html;

    const go = view.querySelector("[data-go]");
    if (go) go.onclick = (e) => { e.preventDefault(); document.querySelector('#nav button[data-t="billing"]').click(); };
    const msg = (id, text, ok) => { const el = document.getElementById(id); el.innerHTML = `<span class="${ok ? "" : "err"}">${esc(text)}</span>`; };
    const top = document.getElementById("topup");
    if (top) top.onclick = async () => {
      top.disabled = true;
      try { const r = await api("/wallet/topup", { method: "POST", body: JSON.stringify({ amountUsd: Number(document.getElementById("amt").value) }) });
        msg("topmsg", r.pending ? "Payment is processing. Your balance updates when it clears." : "Added. New balance " + money(r.balanceUsd), true); setTimeout(() => window.WZWallet(h), 1200);
      } catch (e) { msg("topmsg", e.message, false); top.disabled = false; }
    };
    document.getElementById("save").onclick = async () => {
      try { await api("/wallet/settings", { method: "POST", body: JSON.stringify({ enabled: document.getElementById("en").checked, lowAlertUsd: Number(document.getElementById("low").value),
        autoTopUp: { enabled: document.getElementById("auto").checked, amountUsd: Number(document.getElementById("autoAmt").value), belowUsd: Number(document.getElementById("autoBelow").value) } }) });
        msg("savemsg", "Saved", true);
      } catch (e) { msg("savemsg", e.message, false); }
    };
    document.getElementById("addRow").onclick = () => {
      const d = document.createElement("div"); d.className = "small auto-row"; d.style.cssText = ROW;
      d.innerHTML = `<input class="tagIn" placeholder="feature tag" style="${IN}"> <span>→</span> <select class="modelIn" style="${SEL}">${opts("wz/fast")}</select>`;
      document.getElementById("autoRows").appendChild(d);
    };
    document.getElementById("saveAuto").onclick = async () => {
      const map = {};
      document.querySelectorAll(".auto-row").forEach((r, i) => { const t = i === 0 ? "*" : r.querySelector(".tagIn").value.trim(); if (t) map[t] = r.querySelector(".modelIn").value; });
      try { await api("/wallet/settings", { method: "POST", body: JSON.stringify({ autoModels: map }) }); msg("automsg", "Saved", true); }
      catch (e) { msg("automsg", e.message, false); }
    };
  };
})();
