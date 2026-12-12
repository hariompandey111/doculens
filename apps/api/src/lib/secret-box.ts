import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../config.js";

/** AES-256-GCM for small secrets (users' API keys). Format: v1.<iv>.<tag>.<ciphertext>, base64url. */

let cachedKey: Buffer | null = null;

function loadKey(): Buffer {
  if (cachedKey) return cachedKey;
  let encoded = config.APP_ENCRYPTION_KEY;
  if (!encoded) {
    if (config.isProd && config.ALLOW_GENERATED_KEY !== "true") throw new Error("APP_ENCRYPTION_KEY must be set in production.");
    const file = join(config.STORAGE_DIR, ".encryption-key");
    if (!existsSync(file)) {
      mkdirSync(config.STORAGE_DIR, { recursive: true });
      try {
        // "wx": the API and the worker may start together; whichever writes first wins.
        writeFileSync(file, randomBytes(32).toString("base64"), { mode: 0o600, flag: "wx" });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
    }
    encoded = readFileSync(file, "utf8").trim();
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) throw new Error("APP_ENCRYPTION_KEY must decode to 32 bytes.");
  cachedKey = key;
  return key;
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", loadKey(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), body.toString("base64url")].join(".");
}

export function decryptSecret(sealed: string): string {
  const [version, iv, tag, body] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !body) throw new Error("Unrecognised secret format.");
  const decipher = createDecipheriv("aes-256-gcm", loadKey(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}

/** Fails fast at startup instead of on the first key save. */
export function assertEncryptionReady(): void {
  loadKey();
}
