/** Remove credential-like fields before exposing provider config to merchant dashboard clients. */
export function redactPublicConfig(value, depth = 0) {
  if (depth > 4) return null;
  if (Array.isArray(value)) return value.slice(0,50).map(item=>redactPublicConfig(item,depth+1));
  if (value && typeof value === "object") {
    const safe = {};
    for (const [key,item] of Object.entries(value).slice(0,100)) {
      if (/(secret|token|password|api.?key|private|credential|authorization|signature)/i.test(key)) continue;
      safe[String(key).slice(0,80)] = redactPublicConfig(item,depth+1);
    }
    return safe;
  }
  if (typeof value === "string") return value.slice(0,500);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  return null;
}
