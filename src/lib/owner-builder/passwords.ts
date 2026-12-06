import { createHash, randomBytes, scryptSync, timingSafeEqual } from "crypto";

const SCRYPT_KEYLEN = 64;

/** Hash a plaintext password with random salt (scrypt$salt$hex). */
export function hashObPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

/** Verify plaintext against a stored scrypt$salt$hash value. */
export function verifyObPassword(password: string, stored: string): boolean {
  const parts = String(stored ?? "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  try {
    const actualHex = scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
    const expected = Buffer.from(expectedHex, "hex");
    const actual = Buffer.from(actualHex, "hex");
    if (expected.length !== actual.length) return false;
    return timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** Deterministic digest for privacy-safe mobile lookups (last-4 + name fallbacks stay plain). */
export function normalizeMobileDigits(mobile: string): string {
  return String(mobile ?? "").replace(/\D/g, "");
}

export function mobileLookupKey(mobile: string): string {
  const digits = normalizeMobileDigits(mobile);
  return createHash("sha256").update(digits).digest("hex");
}
