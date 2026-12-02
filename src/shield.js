import { breakerGate } from "./breaker.js";
import { firewall, firewallRecord } from "./firewall.js";
import { sanitizeTaskId, sanitizeTaskType } from "./receipts.js";
import { allowedBy } from "./tenants.js";
import { resolveProvider } from "./providers.js";
import { spanFields, toolFields } from "./traces.js";
import { regionOf, inRegion, regionalAlternative } from "./residency.js";

/**
 * Checks every request gets before it leaves for a provider (after budgets):
 * the circuit breaker for its agent session, then the secrets & personal-data firewall
 * (which may mask the body in place). Returns null, or { status, code, message } to refuse.
 * Fields for the event log go on req.wzTeam (spread into every event).
 */
export function shieldRequest(ctx, tenant, req, body) {
  const extra = (req.wzTeam ||= {});
  const taskId = sanitizeTaskId(req.headers["x-wastezero-task"]);
  Object.assign(extra, spanFields(req), toolFields(body, null));
  if (taskId) { extra.taskId = taskId; const tt = sanitizeTaskType(req.headers["x-wastezero-task-type"]); if (tt) extra.taskType = tt; }
  // Company allowlists: the requested model and its provider must be permitted.
  const { provider } = resolveProvider(ctx.config, { model: body.model, header: req.headers["x-wastezero-provider"] });
  if (!allowedBy(tenant.policy, provider?.name, body.model)) {
    return { status: 403, code: "model_not_allowed", message: `Your company's policy doesn't allow ${body.model}${provider ? ` (${provider.name})` : ""} through WasteZero. Allowed: ${[...(tenant.policy.allowedProviders || []), ...(tenant.policy.allowedModels || [])].join(", ")}.` };
  }
  // Data residency: stay on endpoints in the company's region, switching to the provider's regional endpoint if there is one.
  const region = regionOf(tenant.policy);
  if (region !== "any") {
    let p = provider;
    if (p && !inRegion(tenant.policy, p) && !req.headers["x-wastezero-provider"]) {
      const alt = regionalAlternative(ctx.config, p, region);
      if (alt) { req.headers["x-wastezero-provider"] = alt.name; p = alt; }
    }
    if (!ctx.config.offers?.[body.model] && body.model !== "wz/auto" && !inRegion(tenant.policy, p)) {
      return { status: 403, code: "residency_blocked", message: `Your company keeps AI processing in the ${region.toUpperCase()} region, and ${p ? `${p.name}${p.region ? ` processes in ${p.region.toUpperCase()}` : " has no declared region"}` : "this provider is unknown"}. Use a model from a provider with an ${region.toUpperCase()} endpoint.` };
    }
    extra.residency = region;
  }
  req.wzAllowed = (model, providerName = null) => {
    const p = providerName ? ctx.config.providers[providerName] : resolveProvider(ctx.config, { model, header: req.headers["x-wastezero-provider"] }).provider;
    return allowedBy(tenant.policy, p?.name, model) && inRegion(tenant.policy, p);
  };
  const tripped = breakerGate(ctx, tenant, req, body);
  if (req.wzSession) { extra.sessionKey = req.wzSession.key; extra.sessionLabel = req.wzSession.label; }
  if (tripped) return { status: tripped.status, code: "session_paused", message: tripped.message };
  const fw = firewall(body, tenant.policy);
  const record = firewallRecord(fw, tenant.policy);
  if (record) extra.firewall = record;
  if (fw.block) {
    if (fw.block === "injection") {
      ctx.events.add({ tenantId: tenant.id, timestamp: new Date().toISOString(), status: 403, blockedBy: "injection", model: body.model, actualCostUsd: 0, baselineCostUsd: 0, savingsUsd: 0, ...extra })
        .catch((e) => ctx.log.error("firewall event failed:", e.message));
      return { status: 403, code: "prompt_injection_blocked", message: `WasteZero blocked this request: ${fw.injectionWhere.includes("tool") ? "a tool result" : "a message"} contains what looks like a prompt injection (${Object.keys(fw.injection).join(", ").replace(/_/g, " ")}). Check where that content came from (your company's security setting).` };
    }
    const what = fw.block === "secrets" ? `secrets (${Object.keys(fw.secrets).join(", ")})` : `personal data (${Object.keys(fw.pii).join(", ")})`;
    ctx.events.add({ tenantId: tenant.id, timestamp: new Date().toISOString(), status: 403, blockedBy: "firewall", model: body.model, actualCostUsd: 0, baselineCostUsd: 0, savingsUsd: 0, ...extra })
      .catch((e) => ctx.log.error("firewall event failed:", e.message));
    return { status: 403, code: "blocked_by_firewall", message: `WasteZero blocked this request: it contains ${what}. Remove them and try again (your company's security setting).` };
  }
  return null;
}
