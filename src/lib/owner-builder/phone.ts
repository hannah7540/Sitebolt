/** Strip non-digits from a mobile string. */
export function digitsOnly(mobile: string): string {
  return String(mobile ?? "").replace(/\D/g, "");
}

/**
 * Canonical AU mobile form: `61` + 9-digit local (no leading 0).
 * Handles `04…`, `+614…`, `614…`, and bare `4…` (9 digits).
 */
export function canonicalizeAuMobile(mobile: string): string {
  let digits = digitsOnly(mobile);
  if (!digits) return "";

  if (digits.startsWith("610") && digits.length >= 12) {
    digits = `61${digits.slice(3)}`;
  }
  if (digits.startsWith("0") && digits.length === 10) {
    digits = `61${digits.slice(1)}`;
  }
  if (digits.length === 9 && digits.startsWith("4")) {
    digits = `61${digits}`;
  }
  if (digits.startsWith("61") && digits.length === 11) {
    return digits;
  }
  return digits;
}

/** Storage / query variants that all normalize to the same AU mobile. */
export function auMobileVariants(mobile: string): string[] {
  const canonical = canonicalizeAuMobile(mobile);
  if (!canonical) return [];

  const variants = new Set<string>([canonical]);
  if (canonical.startsWith("61") && canonical.length === 11) {
    const local9 = canonical.slice(2);
    variants.add(`0${local9}`);
    variants.add(local9);
    variants.add(`+${canonical}`);
  }
  variants.add(digitsOnly(mobile));
  return [...variants].filter(Boolean);
}

export function mobilesMatchExact(a: string, b: string): boolean {
  const left = canonicalizeAuMobile(a);
  const right = canonicalizeAuMobile(b);
  return Boolean(left) && left === right;
}
