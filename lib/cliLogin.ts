import { createHash, randomBytes } from "crypto";

// Terminal sign-in for `shiplock init` (migration 116), the way Claude Code
// does it: OAuth's authorization code with PKCE (RFC 7636, S256). The CLI
// keeps a random verifier and sends only its challenge; ShipLock stores
// only the code's SHA-256. A leaked code is useless without the verifier.

export const CODE = /^[A-Za-z0-9_-]{43}$/;
export const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
export const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

export function newCode(): string {
  return randomBytes(32).toString("base64url");
}

export function hashCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/** S256: base64url(SHA-256(verifier)), as the CLI computes it. */
export function challengeFor(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}
