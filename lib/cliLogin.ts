import { createHash, randomBytes, randomInt } from "crypto";

// Terminal sign-in for `shiplock init` (migration 115). The CLI holds the
// device secret; ShipLock stores only its SHA-256. The customer types the
// short code on shiplock.dev/cli, so it is never carried in a link.

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0, 1, I or O
export const USER_CODE = /^[A-HJ-NP-Z2-9]{8}$/;
export const DEVICE_CODE = /^[A-Za-z0-9_-]{43}$/;
export const LOGIN_SECONDS = 600;
export const POLL_SECONDS = 5;

export function newDeviceCode(): string {
  return randomBytes(32).toString("base64url");
}

export function newUserCode(): string {
  return Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
}

export function hashDeviceCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/** "abcd-2345" as typed becomes "ABCD2345"; anything else stays invalid. */
export function normalizeUserCode(typed: string): string {
  return typed.replace(/[\s-]/g, "").toUpperCase();
}
