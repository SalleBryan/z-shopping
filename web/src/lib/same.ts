/** The same values, whatever order their fields come in; one that is left out is the same as null. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b || (a ?? null) === (b ?? null)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && a.length !== (b as unknown[]).length) return false;
  const [x, y] = [a, b] as Record<string, unknown>[];
  return [...new Set([...Object.keys(x!), ...Object.keys(y!)])].every((k) => same(x![k], y![k]));
}
