/* WasteZero dashboard: Subscriptions & shadow AI tab. Plain browser script. */
(function () {
  "use strict";
  const money = (n) => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const ago = (iso) => { if (!iso) return "never"; const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000); return d <= 0 ? "today" : d === 1 ? "yesterday" : d + " days ago"; };

  window.WZSubs = async function (h) {
    const { view, api, esc, table, when } = h;
    async function render(r) {
      r = r || (await api("/subscriptions"));
      const c = r.connected, any = c.cursor || c.copilot || c.openai || c.anthropic;
      let html = `<div class="grid3">
<div class="card kpi"><div class="stat">${money(r.idleMonthlyUsd)}</div><div class="small muted">a month on seats nobody used in 30 days</div></div>
<div class="card kpi"><div class="stat">${money(r.outsideUsd)}</div><div class="small muted">API spend in 30 days that bypasses WasteZero</div><div class="delta">No budgets, firewall or savings on it</div></div>
<div class="card kpi"><div class="stat">${r.claudeCodeOutside.length}</div><div class="small muted">Claude Code users not set up in WasteZero for Teams</div></div></div>`;
      if (r.syncedAt) html += `<p class="small muted">Last read from the vendors ${when(r.syncedAt)}. <a href="#" id="syncNow">Read again now</a></p>`;
      for (const [k, msg] of Object.entries(r.errors)) html += `<div class="notice bad"><strong>${esc(k)}:</strong> ${esc(msg)}</div>`;

      for (const t of r.tools) {
        html += `<h2 style="margin-top:24px">${esc(t.tool)}: ${t.active30} of ${t.seats} seats used in 30 days</h2>`;
        if (t.idle.length) html += `<p class="small">${t.idle.length} idle seat${t.idle.length > 1 ? "s" : ""} at about ${money(t.priceUsd)} each: <strong>${money(t.idleMonthlyUsd)} a month</strong>. Remove them or hand them to someone who'll use them.</p>` +
          table(t.idle.slice(0, 100), [["Seat", (x) => esc(x.who)], ["Last used", (x) => ago(x.lastActiveAt)], ["", (x) => (x.role ? `<span class="tag grey">${esc(x.role)}</span>` : x.plan ? `<span class="tag grey">${esc(x.plan)}</span>` : "")]]);
        else html += '<p class="small muted">Every seat was used in the last 30 days.</p>';
        if (t.unknown?.length) html += `<p class="small">Not in your WasteZero for Teams people list: ${t.unknown.slice(0, 20).map(esc).join(", ")}${t.unknown.length > 20 ? "…" : ""}</p>`;
      }
      if (r.bypass.length) {
        html += `<h2 style="margin-top:24px">Shadow AI: spend that doesn't go through WasteZero</h2><p class="small muted">Your provider's own total for the last 30 days, against what WasteZero saw on your keys. The gap is usually an app, script or person calling the provider directly.</p>` +
          table(r.bypass, [["Provider", (x) => esc(x.provider)], ["Total (provider)", (x) => money(x.totalUsd)], ["Through WasteZero", (x) => money(x.throughWasteZeroUsd)],
            ["Outside", (x) => `<strong>${money(x.outsideUsd)}</strong> <span class="tag ${x.outsidePct > 25 ? "bad" : x.outsidePct > 5 ? "warn" : ""}">${x.outsidePct}%</span>`]]);
      }
      if (r.claudeCodeOutside.length) html += `<h3 style="margin-top:20px">Claude Code users outside WasteZero for Teams (last 7 days)</h3>` +
        table(r.claudeCodeOutside.slice(0, 50), [["Person", (x) => esc(x.who)], ["Sessions", (x) => x.sessions], ["Estimated cost", (x) => money(x.costUsd)]]);

      html += `<h2 style="margin-top:28px">Connections</h2><div class="card"><p class="small muted">Read-only admin keys. WasteZero reads seat lists, last-activity dates and spend totals once a day, never prompts or code. Keys are stored encrypted.</p>
<div class="grid2">
<div><label>Cursor admin API key ${c.cursor ? `<span class="tag">connected ${esc(c.cursor.keyHint || "")}</span>` : ""}</label><input id="vCursor" type="password" placeholder="${c.cursor ? "leave blank to keep" : "Cursor dashboard → Settings → API keys"}"></div>
<div><label>GitHub organisation and token for Copilot seats ${c.copilot ? `<span class="tag">connected</span>` : ""}</label><div class="row" style="flex-wrap:nowrap"><input id="vGhOrg" placeholder="acme" value="${esc(c.copilot?.org || "")}" style="max-width:140px"><input id="vGhTok" type="password" placeholder="${c.copilot ? "leave blank to keep" : "token with manage_billing:copilot"}"></div></div>
<div><label>OpenAI admin key ${c.openai ? `<span class="tag">connected ${esc(c.openai.keyHint || "")}</span>` : ""}</label><input id="vOpenai" type="password" placeholder="${c.openai ? "leave blank to keep" : "sk-admin-… (platform.openai.com → Admin keys)"}"></div>
<div><label>Anthropic Admin API key ${c.anthropic ? `<span class="tag">connected ${esc(c.anthropic.keyHint || "")}</span>` : ""}</label><input id="vAnth" type="password" placeholder="${c.anthropic ? "leave blank to keep" : "sk-ant-admin… (Console → Settings → Admin keys)"}"></div>
</div>
<details style="margin-top:10px"><summary class="small">Seat prices (USD per seat per month)</summary><div class="grid3" style="margin-top:8px">
<div><label>Cursor</label><input id="pCursor" type="number" value="${c.prices.cursor}"></div><div><label>Copilot Business</label><input id="pCb" type="number" value="${c.prices.copilot_business}"></div><div><label>Copilot Enterprise</label><input id="pCe" type="number" value="${c.prices.copilot_enterprise}"></div></div></details>
<div class="row" style="margin-top:12px"><button class="btn sm" id="saveV">Save and read now</button>${any ? '<button class="btn sm alt" id="dropV">Disconnect all</button>' : ""}<span id="vMsg" class="small"></span></div></div>`;
      view.innerHTML = html;
      const $ = (s) => view.querySelector(s);
      const msg = (t, ok) => { $("#vMsg").innerHTML = `<span class="${ok ? "" : "err"}">${esc(t)}</span>`; };
      const sync = async () => { msg("Reading from the vendors…", true); try { render(await api("/subscriptions/sync", { method: "POST", body: "{}" })); } catch (e) { msg(e.message); } };
      if ($("#syncNow")) $("#syncNow").onclick = (e) => { e.preventDefault(); sync(); };
      $("#saveV").onclick = async () => {
        const b = { prices: { cursor: Number($("#pCursor").value), copilot_business: Number($("#pCb").value), copilot_enterprise: Number($("#pCe").value) } };
        if ($("#vCursor").value) b.cursor = { key: $("#vCursor").value };
        if ($("#vGhOrg").value && ($("#vGhTok").value || c.copilot)) b.copilot = { org: $("#vGhOrg").value, token: $("#vGhTok").value };
        if ($("#vOpenai").value) b.openai = { key: $("#vOpenai").value };
        if ($("#vAnth").value) b.anthropic = { key: $("#vAnth").value };
        try { await api("/subscriptions/connections", { method: "PUT", body: JSON.stringify(b) }); await sync(); } catch (e) { msg(e.message); }
      };
      if ($("#dropV")) $("#dropV").onclick = async () => { try { await api("/subscriptions/connections", { method: "PUT", body: JSON.stringify({ cursor: null, copilot: null, openai: null, anthropic: null }) }); render(); } catch (e) { msg(e.message); } };
    }
    await render();
  };
})();
