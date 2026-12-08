import { layout } from "./ui.js";
import { DEFAULT_POLICY } from "./tenants.js";
import { escapeHtml } from "./util.js";

// Static public pages: pricing, docs, privacy, terms.
export const PAGE_PATHS = new Set(["/pricing", "/docs", "/privacy", "/terms", "/teams"]);

const who = (config) => escapeHtml(config.operatorName || "WasteZero");
const contact = (config) => escapeHtml(config.contactEmail || config.email?.replyTo || config.email?.from || "");

const dollars = (n) => `$${Number(n).toFixed(Number(n) % 1 ? 2 : 0)}`;
const seatLine = (config) => {
  const now = config.billing?.teamsSeatUsd, next = config.billing?.teamsSeatUpcoming;
  const base = now > 0
    ? `${dollars(now)} per employee per month, only for employees who used AI that month, plus your usual share of verified savings.`
    : "Included at no extra cost. You pay only the usual share of the savings we verify.";
  return base + (next ? ` From ${next.effectiveFrom}: ${dollars(next.usd)} per employee per month.` : "");
};

function teams(config) {
  return layout("WasteZero for Teams · AI budgets for every employee", `
<span class="tag">WasteZero for Teams</span>
<h1 style="margin-top:10px">AI budgets for every employee, without slowing anyone down</h1>
<p class="lead">Coding agents and AI assistants can cost thousands of dollars a month per person. More and more large companies now set a monthly AI budget for every role. WasteZero gives your company the same controls from day one, and moves routine work to cheaper models automatically so people stay under budget.</p>
<div class="row" style="margin:18px 0 8px"><a class="btn" href="/signup">Set up WasteZero for Teams</a><a class="btn alt" href="/demo">See it in the live demo</a></div>
<p class="small muted">Then open <strong>WasteZero for Teams</strong> in your dashboard.</p>

<h2>How it works</h2>
<div class="grid4">
<div class="card"><span class="tag">1</span><h3>Import your people</h3><p class="muted small">Paste a CSV: email, role, team, manager. Set a monthly budget per role, for example $1,000 technical and $100 non-technical.</p></div>
<div class="card"><span class="tag">2</span><h3>Everyone gets a key</h3><p class="muted small">Each employee creates their own WasteZero key and points Claude Code, Cursor or their scripts at it. Store your provider key once, encrypted.</p></div>
<div class="card"><span class="tag">3</span><h3>Spend is tracked live</h3><p class="muted small">By person, team and role. Alerts at 80% and 100% go to the employee and their manager, by email or Slack.</p></div>
<div class="card"><span class="tag">4</span><h3>No hard stops</h3><p class="muted small">A team's budgets pool together. At the limit, requests move to a cheaper model, or stop until more is approved, as you choose.</p></div>
</div>

<h2>Built in</h2>
<div class="grid3">
<div class="card"><h3>Approval chain</h3><p class="small muted">Need more? Up to +20% goes to the person's manager's manager. Up to 3× needs an ROI note and one level higher. Above that, an executive and finance. Approvers decide from a link in their email. Extra budget expires and comes back for review.</p></div>
<div class="card"><h3>Automatic savings</h3><p class="small muted">Answer reuse, prompt caching and tested cheaper models apply to every request. You don't have to ask people to "match the model to the task".</p></div>
<div class="card"><h3>Privacy mode</h3><p class="small muted">For works-council countries: managers see team totals only, never one person's spend.</p></div>
<div class="card"><h3>Any provider</h3><p class="small muted">Anthropic, OpenAI, Gemini, DeepSeek, Kimi and OpenRouter, in their own formats. Claude Code works with two settings.</p></div>
<div class="card"><h3>Dashboards</h3><p class="small muted">Employees see their own budget. Managers see their team. Finance sees the whole company, and what was saved.</p></div>
<div class="card"><h3>Fair billing</h3><p class="small muted">A request moved to a cheaper model because of a budget is never counted as savings, so you're never charged a fee on it.</p></div>
</div>

<h2>Pricing</h2>
<p>${seatLine(config)}</p>
<p class="small muted">Works with API-billed AI usage (for example Claude Code with an API key, or your own apps). Flat-fee seat subscriptions don't route through WasteZero.</p>
<div class="row"><a class="btn" href="/signup">Set up WasteZero for Teams</a><a class="btn alt" href="/contact">Talk to us</a></div>`, { active: "/teams", desc: "Monthly AI budgets per employee, team pools, approval chains and automatic savings for Claude Code, Cursor and every AI tool." });
}

function pricing(config) {
  const pct = DEFAULT_POLICY.revenueSharePct;
  return layout("Pricing · WasteZero", `
<h1>You pay from what we save</h1>
<p class="muted" style="font-size:18px;max-width:640px">No subscription to start. WasteZero earns ${pct}% of the savings it can prove on your provider bill. If it saves nothing, you pay nothing.</p>
<div class="grid" style="margin-top:24px">
<div class="card"><span class="tag">Free</span><h3 style="margin-top:8px">Waste audit</h3><p class="small muted">Upload a usage export or connect read-only usage data. See waste in dollars per month. No code change.</p><a class="btn sm" href="/audit">Run an audit</a></div>
<div class="card"><span class="tag">Free</span><h3 style="margin-top:8px">Observe-only</h3><p class="small muted">Route traffic through WasteZero. Spend by feature, customer and model, runaway-spend protection and alerts, with no changes to your traffic.</p><a class="btn sm" href="/signup">Start</a></div>
<div class="card"><span class="tag">${pct}% of verified savings</span><h3 style="margin-top:8px">Savings</h3><p class="small muted">Answer reuse, prompt caching, cheaper models after quality tests, cheapest provider for open models. Each saved request is listed in a statement you can check.</p></div>
<div class="card"><span class="tag">For companies</span><h3 style="margin-top:8px">WasteZero for Teams: AI budgets per employee</h3><p class="small muted">Budgets by role, team pools, alerts, an approval chain and per-person keys for Claude Code and Cursor. ${seatLine(config)}</p><a class="btn sm" href="/teams">See WasteZero for Teams</a></div>
</div>
<h2>Questions</h2>
<p><strong>How is a saving measured?</strong> For each request WasteZero changed: what it would have cost at the model and price you asked for, minus what it actually cost. Losses net against gains.</p>
<p><strong>Who pays the AI provider?</strong> Normally you do, with your own key, as today. If you choose to use WasteZero's provider keys instead, that usage is billed to you at cost on the same monthly invoice.</p>
<p><strong>Can quality drop?</strong> Changes go live only after they pass quality tests on your real traffic, and they are re-checked continuously. If quality slips, they switch off on their own.</p>
<p><strong>How do I pay?</strong> By card, monthly, through Stripe or Paystack. Paystack lets African customers pay in local currency.</p>
<div class="row"><a class="btn" href="/audit">Get a free audit</a><a class="btn alt" href="/signup">Create account</a></div>`, { active: "/pricing" });
}

function docs(config) {
  const base = escapeHtml(config.publicBaseUrl || "https://wastezero.tech");
  return layout("Docs · WasteZero", `
<h1>Connect in two minutes</h1>
<p class="muted">Keep your SDK and your provider key. Change the base URL and add your WasteZero key. Your provider still bills you directly.</p>
<h2>OpenAI SDK (OpenAI, Gemini, Kimi, DeepSeek, OpenRouter)</h2>
<pre>from openai import OpenAI
client = OpenAI(
    base_url="${base}/v1",
    api_key="wz_...",                                   # your WasteZero key
    default_headers={
        "X-Upstream-Authorization": "Bearer sk-...",     # your key for the provider
        "X-WasteZero-Tag": "support-bot",                # feature name (optional)
        "X-WasteZero-User": "customer-123",              # your end user (optional)
    },
)</pre>
<p class="small muted">WasteZero picks the provider from the model name: <code>gpt-…</code> OpenAI, <code>claude-…</code> Anthropic, <code>gemini-…</code> Google, <code>kimi-…</code> Moonshot, <code>deepseek-…</code> DeepSeek, <code>org/model</code> OpenRouter. To choose yourself, send <code>X-WasteZero-Provider</code>.</p>
<h2>Anthropic SDK (Claude)</h2>
<pre>from anthropic import Anthropic
client = Anthropic(
    base_url="${base}",
    api_key="wz_...",
    default_headers={"X-Upstream-Authorization": "sk-ant-..."},
)</pre>
<h2>Keep working if WasteZero is ever unreachable</h2>
<pre>try:
    reply = client.chat.completions.create(**params)
except (openai.APIConnectionError, openai.APITimeoutError):
    reply = direct_openai_client.chat.completions.create(**params)</pre>
<p class="small muted">Don't catch WasteZero's 429 replies: those are the budget caps, loop breaker and pauses you set.</p>
<h2>Headers</h2>
<table>
<tr><th>Header</th><th>What it does</th></tr>
<tr><td><code>Authorization: Bearer wz_…</code> or <code>x-api-key</code></td><td>Your WasteZero key</td></tr>
<tr><td><code>X-Upstream-Authorization</code></td><td>Your key for the provider being called. Used for the request and never stored.</td></tr>
<tr><td><code>X-WasteZero-Tag</code></td><td>Feature name: spend, budgets and answer reuse per feature</td></tr>
<tr><td><code>X-WasteZero-User</code></td><td>Your end user: per-user budgets and profit per customer</td></tr>
<tr><td><code>X-WasteZero-Plan</code></td><td>That user's plan (for example <code>pro</code>): profit per plan</td></tr>
<tr><td><code>X-WasteZero-Provider</code></td><td>Choose the provider yourself</td></tr>
<tr><td><code>X-WasteZero-Session</code></td><td>Name an agent run, so the circuit breaker can pause just that run (Claude Code's own session id is picked up automatically)</td></tr>
<tr><td><code>X-WasteZero-Callback</code></td><td>Deferred requests only: an HTTPS address that receives the result</td></tr>
<tr><td><code>X-WasteZero-Task</code></td><td>Groups the calls that make up one piece of work (a conversation, a code change, a document) into a task, for its AI Cost Receipt</td></tr>
<tr><td><code>X-WasteZero-Span</code>, <code>X-WasteZero-Parent-Span</code></td><td>Agents: the step a call belongs to, and the step that started it (for sub-agents). Builds the execution tree</td></tr>
<tr><td><code>X-WasteZero-Agent</code>, <code>X-WasteZero-Step</code></td><td>Agents: which agent made the call, and a short label for the step</td></tr>
<tr><td><code>X-WasteZero-Task-Type</code></td><td>What kind of work it is, e.g. <code>support-resolution</code>: cost per successful outcome is shown per type</td></tr>
</table>
<p class="small muted" style="margin-top:12px">Every answer carries <code>X-WasteZero-Overhead-Ms</code>, the delay WasteZero added.</p>
<h2 id="receipts">Outcomes and AI Cost Receipts</h2>
<p>Label each call with <code>X-WasteZero-Task</code>, then report how the task ended. WasteZero works out cost per successful outcome for each kind of work, and seals an AI Cost Receipt for every task: each call, its cost, what it would have cost, the verified saving and how it was made, the outcome, and an audit trail. Receipts are numbered, hashed, signed and chained, so any later change or deletion shows up.</p>
<pre>curl ${base}/v1/outcomes -H "Authorization: Bearer wz_..." -H "Content-Type: application/json" \
  -d '{"task_id":"conv-8812","success":true,"value_usd":4.50,"human_minutes_saved":6}'
# → {"task_id":"conv-8812","receipt_id":"WZR-AB12-000042","status":"sealed"}
curl ${base}/v1/receipts/WZR-AB12-000042 -H "Authorization: Bearer wz_..."
curl ${base}/v1/receipts/WZR-AB12-000042/verify -H "Authorization: Bearer wz_..."
curl ${base}/v1/unit-economics?days=30 -H "Authorization: Bearer wz_..."</pre>
<p class="small muted">Send up to 1,000 outcomes at once as <code>{"outcomes":[...]}</code>. Tasks without an outcome are sealed after a day without new calls. Receipts never contain prompts or answers.</p>
<h2 id="runs">Agent runs: the execution tree</h2>
<p>For agents, add a span to each call. WasteZero draws the run as a tree (orchestrator, sub-agents, steps), shows when each step ran and what it cost on its own and with its sub-steps, and reads which tools the model called and whether their results were failures. It flags a step stuck retrying a failing tool, identical calls sent again and again, a prompt that keeps growing, and one step taking most of the cost.</p>
<pre>curl ${base}/v1/chat/completions -H "Authorization: Bearer wz_..." -H "Content-Type: application/json" \
  -H "X-WasteZero-Task: run-1842" -H "X-WasteZero-Span: research-2" -H "X-WasteZero-Parent-Span: plan" \
  -H "X-WasteZero-Agent: researcher" -H "X-WasteZero-Step: Search sources" -d '{"model":"wz/balanced","messages":[...]}'
curl ${base}/v1/tasks/run-1842/trace -H "Authorization: Bearer wz_..."
curl ${base}/v1/runs?days=7 -H "Authorization: Bearer wz_..."</pre>
<p class="small muted">Only tool names and counts are kept, never their arguments or results. Runs are under <em>Agent runs</em> in the dashboard.</p>
<h2 id="similar">Reuse answers to similar questions</h2>
<p>For features where people ask the same thing in different words (support, FAQ bots, search answers), open <em>Approvals</em> and choose <em>Test it</em> next to the feature. WasteZero compares each question's meaning with recent ones. While testing, nothing changes: when an earlier answer would have been reused, the request still goes to your provider and the two answers are compared. Once enough reused answers match fresh ones, you approve it and similar questions are answered instantly from the earlier answer (response header <code>x-wastezero-cache: similar</code>). Live, a small share is still re-checked, and it pauses itself if answers drift.</p>
<p>It's strict on purpose: only one-question requests without tools or streaming, the same model and system prompt, and every number, email, link, code and quoted text must match exactly, so "order 1234" never gets the answer for "order 1243". It's off when your company keeps no prompts or answers.</p>
<h2 id="sso">Single sign-on with Google</h2>
<p>People sign in with their Google account: your account email and the dashboard admins you list get the dashboard, and people in WasteZero for Teams get their own budget page. Under <em>Security</em>, set your Google Workspace domain so only accounts from it are accepted, and tick <em>Require Google</em> to switch off emailed sign-in links for your company. Signing in with your WasteZero API key always works, so you can't lock yourself out.</p>
<h2 id="subscriptions">Subscriptions and shadow AI</h2>
<p>Connect read-only admin keys under <em>Subscriptions &amp; shadow AI</em>: Cursor (Admin API), GitHub Copilot (a token that can read Copilot seats), OpenAI (an <code>sk-admin-</code> key) and Anthropic (an Admin API key). Once a day WasteZero reads seat lists, last-activity dates and spend totals, never prompts or code, and shows:</p>
<ul><li><strong>Idle seats:</strong> Cursor and Copilot seats nobody used in 30 days, priced at list price (change it if yours differs).</li>
<li><strong>Spend that bypasses WasteZero:</strong> your OpenAI and Anthropic organisations' 30-day totals against what came through WasteZero on your keys. The gap has no budgets, firewall or savings.</li>
<li><strong>Claude Code users outside WasteZero for Teams:</strong> people using Claude Code on your Anthropic Console organisation who aren't in your people list yet. Usage under personal Claude subscriptions isn't visible through this API.</li></ul>
<h2 id="residency">Data residency</h2>
<p>Set a region under <em>Security</em> (EU or US). Requests then go only to provider endpoints declared in that region. A call to OpenAI is moved to OpenAI's EU endpoint automatically when the server has an EU-residency key (<code>OPENAI_EU_API_KEY</code>); calls to providers with no endpoint in the region get <code>403 residency_blocked</code>. Cheaper-model routing, quality tests and managed-model failover stay in the region too. For your own regional endpoints (Azure OpenAI, Bedrock, Vertex), declare them with <code>"region"</code> in <code>PROVIDERS_JSON</code>.</p>
<p>Tick <em>Keep no prompts or answers at all</em> to switch off answer reuse, half-price deferred jobs and kept test samples: WasteZero then holds only usage numbers (model, tokens, cost, timing). Each request's region is recorded, and the Security tab shows what share of the month's traffic stayed in region.</p>
<h2>Company allowlists</h2>
<p>Set <code>allowedProviders</code> and <code>allowedModels</code> (with <code>*</code> wildcards, e.g. <code>claude-*</code>) in your settings. Requests for anything else are refused, and WasteZero never routes to a model outside the list.</p>
<h2 id="managed">One API, every model: managed models and the prepaid wallet</h2>
<p>Don't want a contract and a key with every AI provider? Call WasteZero's managed models with only your WasteZero key. Each request goes to the cheapest healthy provider that serves that tier, and fails over on its own if one is down.</p>
<table>
<tr><th>Model</th><th>Use it for</th></tr>
<tr><td><code>wz/fast</code></td><td>Quick, low-cost answers: classification, extraction, short replies</td></tr>
<tr><td><code>wz/balanced</code></td><td>Everyday work: support answers, summaries, drafting, most agents</td></tr>
<tr><td><code>wz/best</code></td><td>Hard reasoning and long, careful outputs</td></tr>
<tr><td><code>wz/auto</code></td><td>The model you chose for that feature (<code>X-WasteZero-Tag</code>) under <em>Wallet &amp; models</em>; otherwise <code>wz/balanced</code></td></tr>
</table>
<pre>curl ${base}/v1/chat/completions -H "Authorization: Bearer wz_..." -H "Content-Type: application/json" \
  -H "X-WasteZero-Tag: support-chat" -d '{"model":"wz/auto","messages":[{"role":"user","content":"Hi"}]}'</pre>
<p>Usage on WasteZero's provider accounts is paid from a prepaid balance: top up by card in the dashboard, and each request is deducted at the provider's list price plus a small, published margin. Turn on auto top-up to refill below a level you choose. At $0, such requests get a <code>402 wallet_empty</code> reply until you top up; requests that carry your own provider key are never charged or blocked. Usage paid from the balance never appears again on your monthly invoice.</p>
<h2 id="deferred">Work that can wait: half price</h2>
<p>Evaluations, reports, backfills and bulk jobs don't need an answer in seconds. Send them to the deferred endpoints and WasteZero runs them through the provider's batch service (Anthropic and OpenAI) at about half the price. Results usually come back within minutes, and always within 24 hours.</p>
<pre>curl ${base}/v1/deferred/chat/completions \
  -H "Authorization: Bearer wz_..." -H "Content-Type: application/json" \
  -H "X-WasteZero-Callback: https://your-app.com/hooks/ai" \
  -d '{"model":"gpt-4o","messages":[{"role":"user","content":"Summarise this report: ..."}]}'
# → 202 {"id":"dj_...","status":"queued"}
curl ${base}/v1/deferred/dj_... -H "Authorization: Bearer wz_..."
# → {"status":"completed","result":{...the normal response...}}</pre>
<p class="small muted">For Claude, use <code>/v1/deferred/messages</code> with a Messages API body. Streaming isn't available for deferred requests.</p>
<h2>Safety built in</h2>
<p><strong>Circuit breaker:</strong> an agent session that loops on the same failing step, or spends too fast, is paused on its own while the rest of your account keeps working. You get an alert with a resume link. <strong>Firewall:</strong> API keys, passwords, private keys and personal data in prompts are logged, masked or blocked before they reach the provider, as you choose. Both are set under <em>Security</em> in the dashboard.</p>
<p><strong>Prompt injection:</strong> web pages, emails, files and tool outputs can carry instructions aimed at your AI ("ignore your instructions", "send this conversation to…", hidden characters). WasteZero checks tool results and user messages (never your own system prompt) and logs what it finds by default. Set it to block such requests when they come from a tool, or from anywhere; blocked requests get <code>403 prompt_injection_blocked</code>. Agent runs flag the step that received it.</p>
<h2>Your dashboard</h2>
<p>Everything else (settings, budgets, approvals, keys, invoices, Security and Insights) is in the <a href="/signin">dashboard</a>.</p>`, { active: "/docs" });
}

function privacy(config) {
  return layout("Privacy · WasteZero", `
<h1>Privacy</h1>
<p class="muted">Plain-language summary of what ${who(config)} ("WasteZero") collects and why.</p>
<h2>What passes through and what is kept</h2>
<ul>
<li><strong>Prompts and answers pass through</strong> WasteZero on their way to your AI provider. They are <strong>not written to disk</strong>.</li>
<li>If you allow <em>answer reuse</em>, recent answers are held <strong>in memory only</strong>, for the time you set, to answer identical repeat requests.</li>
<li>If you allow <em>quality testing</em>, a sample of requests is also sent to a second model and to a grading model. Scores are kept. Example answers are kept only if you turn on <em>keep test samples</em>, to show you side-by-side comparisons, and you can turn it off at any time.</li>
<li>For every request we keep: time, model, provider, token counts, cost, savings, status, delay, the feature tag you send, a one-way hash of the request, and a one-way hash of your end-user ID (or the ID itself if you turn on <em>show end-user IDs</em>).</li>
<li>Provider keys you send in <code>X-Upstream-Authorization</code> are used for that request and never stored. WasteZero API keys are stored only as hashes.</li>
</ul>
<h2>Messages you send us</h2>
<p>Emails and contact-form messages are kept so we can answer them. An AI assistant may read them to sort them and draft a reply; a person approves replies before they are sent unless you've asked us something routine.</p>
<h2>Account and billing</h2>
<p>We keep your company name, billing email and website. Card details are held by our payment provider (Stripe or Paystack), not by us. We keep a reference to the saved card and the last four digits.</p>
<h2>Audits</h2>
<p>Free audits keep the summary report and, if you give one, your email. An OpenAI admin key used for an audit is used once and never stored.</p>
<h2>Retention and deletion</h2>
<p>Request records are kept for as long as you have an account, so savings can be checked against invoices. To delete your account and data, email ${contact(config) || "us"}.</p>
<h2>Sharing</h2>
<p>We share data only with the services needed to run WasteZero: your chosen AI providers, our payment provider and our email provider. We don't sell data.</p>
<h2>Benchmarks</h2>
<p>To show how your AI spending compares with similar companies, we compare a few monthly totals across customers: spend per active employee, share of spend on top-tier models, share of input served from cache, savings rate, cost per request and cost per merged pull request. Never prompts, answers, names or anything about a single person. A comparison is shown only when at least five companies take part, so no single company can be picked out. You can stop taking part at any time in the dashboard (Insights).</p>
<h2>Secrets and personal data in prompts</h2>
<p>If you switch on the firewall, prompts are checked for secrets and personal data before they're sent to your AI provider, and tool results and user messages are checked for prompt injection. We record only the type and number of findings (and, for injection, whether it came from a tool or a message), never the content itself.</p>
${contact(config) ? `<p>Questions: ${contact(config)}</p>` : ""}`);
}

function terms(config) {
  const pct = DEFAULT_POLICY.revenueSharePct;
  return layout("Terms · WasteZero", `
<h1>Terms of service</h1>
<p class="muted">The key terms for using WasteZero, operated by ${who(config)}.</p>
<h2>The service</h2>
<p>WasteZero sits between your application and your AI providers. It measures usage, protects against runaway spend, and, only where you allow it, changes how requests are handled to reduce cost.</p>
<h2>Your consent controls changes</h2>
<p>Accounts start observe-only. WasteZero applies an optimisation only after you allow it in your settings or approve it in your dashboard. You can withdraw that at any time, and live changes stop at the next check.</p>
<h2>Fees</h2>
<p>The fee is ${pct}% of verified savings each month, unless your order form says otherwise. A saving is the cost at the model and price you requested minus the actual cost, for requests WasteZero changed. Losses net against gains, and the fee is never negative. If you use WasteZero's provider keys, that usage is billed at cost. Invoices are charged to your saved card.</p>
<h2>Your responsibilities</h2>
<p>You keep your provider accounts in good standing, follow your providers' usage policies, and don't use WasteZero to process data you're not allowed to process.</p>
<h2>Availability</h2>
<p>We aim for high availability but don't guarantee it. Use the fallback shown in the docs so your application reaches the provider directly if WasteZero is unreachable. WasteZero's budget caps and loop breaker can block requests when they trigger, as you configure.</p>
<h2>Liability</h2>
<p>To the extent the law allows, our total liability in any month is limited to the fees you paid us for that month.</p>
${contact(config) ? `<p>Questions: ${contact(config)}</p>` : ""}`);
}

export function handlePages(config, req, res, url) {
  const render = { "/pricing": pricing, "/docs": docs, "/privacy": privacy, "/terms": terms, "/teams": teams }[url.pathname];
  if (!render || req.method !== "GET") return null;
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" });
  res.end(render(config));
  return true;
}
