import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret } from "../src/crypto.ts";
import { db } from "../src/db.ts";
import { saveConnection } from "../src/gcal-sync.ts";
import { makeUser, resetDb } from "./helpers.ts";

describe("token encryption (AES-256-GCM)", () => {
  test("round-trips and never stores plaintext", () => {
    const enc = encryptSecret("1//refresh-token-value");
    expect(enc.startsWith("v1.")).toBe(true);
    expect(enc).not.toContain("refresh-token-value");
    expect(decryptSecret(enc)).toBe("1//refresh-token-value");
  });

  test("uses a fresh IV each time", () => {
    expect(encryptSecret("same")).not.toBe(encryptSecret("same"));
  });

  test("tampering is detected", () => {
    const [v, iv, tag, ct] = encryptSecret("secret").split(".");
    const flipped = Buffer.from(ct, "base64url"); flipped[0] ^= 1;
    expect(() => decryptSecret([v, iv, tag, flipped.toString("base64url")].join("."))).toThrow();
    expect(() => decryptSecret("garbage")).toThrow();
  });

  test("a different key cannot decrypt", () => {
    const enc = encryptSecret("secret");
    const old = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    try { expect(() => decryptSecret(enc)).toThrow(); } finally { process.env.TOKEN_ENCRYPTION_KEY = old; }
  });

  test("ciphertext is bound to its context (aad)", () => {
    const enc = encryptSecret("secret", "user:1");
    expect(decryptSecret(enc, "user:1")).toBe("secret");
    expect(() => decryptSecret(enc, "user:2")).toThrow();
  });

  test("rejects a missing or wrong-size key", () => {
    const old = process.env.TOKEN_ENCRYPTION_KEY;
    try {
      process.env.TOKEN_ENCRYPTION_KEY = "";
      expect(() => encryptSecret("x")).toThrow(/32 bytes/);
      process.env.TOKEN_ENCRYPTION_KEY = randomBytes(16).toString("base64");
      expect(() => encryptSecret("x")).toThrow(/32 bytes/);
    } finally { process.env.TOKEN_ENCRYPTION_KEY = old; }
  });

  test("the refresh token is encrypted in the database", () => {
    resetDb();
    const { user } = makeUser("enc@example.com");
    const raw = (db.query("SELECT encrypted_refresh_token e FROM google_connections WHERE user_id = ?").get(user.id) as any).e as string;
    expect(raw).not.toContain("refresh-token-enc@example.com");
    saveConnection(user.id, "enc@example.com", "rotated-token");
    const raw2 = (db.query("SELECT encrypted_refresh_token e FROM google_connections WHERE user_id = ?").get(user.id) as any).e as string;
    expect(raw2).not.toBe(raw);
    expect(decryptSecret(raw2, `user:${user.id}`)).toBe("rotated-token");
  });
});
