const REQUIRED_METHODS = Object.freeze(["createPayment","fetchStatus","verifyWebhook","refund"]);

export function validateProviderAdapter(adapter) {
  if (!adapter || typeof adapter !== "object") return { valid:false, reason:"adapter must be an object" };
  if (typeof adapter.providerCode !== "string" || !/^[a-z0-9][a-z0-9_-]{1,39}$/.test(adapter.providerCode)) {
    return { valid:false, reason:"providerCode must be a normalized provider identifier" };
  }
  if (!Array.isArray(adapter.railTypes) || !adapter.railTypes.length ||
      adapter.railTypes.some(rail => !["upi_api","gateway"].includes(rail))) {
    return { valid:false, reason:"railTypes must contain supported external rails" };
  }
  for (const method of REQUIRED_METHODS) {
    if (typeof adapter[method] !== "function") return { valid:false, reason:"missing adapter method: "+method };
  }
  return { valid:true, reason:null };
}

export function createProviderAdapterRegistry(adapters = []) {
  const entries = new Map();
  for (const adapter of adapters) {
    const validation = validateProviderAdapter(adapter);
    if (!validation.valid) throw new TypeError(validation.reason);
    for (const rail of adapter.railTypes) {
      const key = adapter.providerCode+"|"+rail;
      if (entries.has(key)) throw new Error("Duplicate provider adapter registration: "+key);
      entries.set(key, adapter);
    }
  }
  return Object.freeze({
    has(providerCode, railType) { return entries.has(String(providerCode||"")+"|"+String(railType||"")); },
    get(providerCode, railType) { return entries.get(String(providerCode||"")+"|"+String(railType||"")) || null; },
    list() { return [...entries.keys()].sort(); }
  });
}

// No live bank/PSP adapter is registered in this phase. External rails remain
// unavailable even if a merchant connection row is manually marked active.
export const PROVIDER_ADAPTERS = createProviderAdapterRegistry([]);
