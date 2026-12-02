/**
 * Data residency.
 *
 * Each provider endpoint declares the region where it processes requests (built-in defaults below,
 * or "region" in PROVIDERS_JSON for your own endpoints, e.g. Azure OpenAI in Sweden or Bedrock in
 * Frankfurt). A company can require one region:
 *   - requests to a provider outside it are moved to the same provider's in-region endpoint when
 *     one is configured (openai → openai-eu), otherwise refused (403 residency_blocked);
 *   - cheaper-model routing, quality tests and managed-model failover never leave the region.
 * "No content storage" additionally switches off everything that keeps prompts or answers, even
 * briefly: answer reuse, half-price deferred jobs and kept test samples. WasteZero then holds only
 * usage metadata (model, tokens, cost, timing), never content.
 */
export const REGIONS = ["eu", "us"];

export const regionOf = (policy) => policy?.residency?.region || "any";
export const noContentStorage = (policy) => !!policy?.residency?.noContentStorage;

/** Is this provider allowed for the company's region? */
export function inRegion(policy, provider) {
  const r = regionOf(policy);
  return r === "any" || (!!provider && provider.region === r);
}

/** The same provider's endpoint in the region, if one is configured (and has a key or the customer brings one). */
export function regionalAlternative(config, provider, region) {
  if (!provider) return null;
  return Object.values(config.providers).find((q) => q !== provider && q.family === provider.family && q.format === provider.format && q.region === region) || null;
}

/** For the Security tab: the setting, where each provider processes, and where this month's requests went. */
export function residencyReport(config, tenant, events, period) {
  const byRegion = {};
  let total = 0;
  for (const e of events) {
    if (e.tenantId !== tenant.id || !String(e.timestamp).startsWith(period) || !e.provider || e.status >= 400) continue;
    const r = config.providers[e.provider]?.region || "unknown";
    byRegion[r] = (byRegion[r] || 0) + 1; total++;
  }
  const region = regionOf(tenant.policy);
  return {
    settings: tenant.policy.residency || { region: "any", noContentStorage: false }, period, total, byRegion,
    inRegionPct: region === "any" || !total ? null : Math.round(((byRegion[region] || 0) / total) * 1000) / 10,
    providers: Object.values(config.providers).map((p) => ({ name: p.name, region: p.region, serverKey: !!p.serverKey }))
  };
}
