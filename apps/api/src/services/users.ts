import { hash, verify } from "@node-rs/argon2";
import type { UserDTO } from "@doclens/shared";
import { CHAT_MODELS, config } from "../config.js";
import { sql } from "../db/client.js";
import { HttpError } from "../lib/http.js";
import { decryptSecret, encryptSecret } from "../lib/secret-box.js";

interface UserRow {
  id: string;
  email: string;
  passwordHash: string;
  apiKeyEnc: string | null;
  apiKeyLast4: string | null;
  chatModel: string | null;
}

export const KEY_UNREADABLE = "Your saved OpenRouter key can no longer be read. Save it again in Settings.";

// A real hash, so that logging in with an unknown email costs the same time as a wrong password.
const DUMMY_HASH = hash("not-a-real-password-just-for-timing");

export function toUserDTO(u: Pick<UserRow, "id" | "email" | "apiKeyEnc" | "apiKeyLast4" | "chatModel">): UserDTO {
  return {
    id: u.id,
    email: u.email,
    hasApiKey: Boolean(u.apiKeyEnc),
    apiKeyLast4: u.apiKeyLast4,
    chatModel: resolveChatModel(u.chatModel),
  };
}

export function resolveChatModel(model: string | null | undefined): string {
  return model && CHAT_MODELS.some((m) => m.id === model) ? model : config.DEFAULT_CHAT_MODEL;
}

export async function createUser(email: string, password: string): Promise<UserRow> {
  const passwordHash = await hash(password);
  try {
    const [row] = await sql<UserRow[]>`
      insert into users (email, password_hash) values (${email}, ${passwordHash})
      returning id, email, password_hash, api_key_enc, api_key_last4, chat_model`;
    return row!;
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      throw new HttpError(409, "An account with this email already exists.", "email_taken");
    }
    throw err;
  }
}

export async function authenticate(email: string, password: string): Promise<UserRow | null> {
  const [row] = await sql<UserRow[]>`
    select id, email, password_hash, api_key_enc, api_key_last4, chat_model from users where email = ${email}`;
  if (!row) {
    await verify(await DUMMY_HASH, password).catch(() => false);
    return null;
  }
  return (await verify(row.passwordHash, password)) ? row : null;
}

export function verifyPassword(user: Pick<UserRow, "passwordHash">, password: string): Promise<boolean> {
  return verify(user.passwordHash, password);
}

export async function getUser(userId: string): Promise<UserRow> {
  const [row] = await sql<UserRow[]>`
    select id, email, password_hash, api_key_enc, api_key_last4, chat_model from users where id = ${userId}`;
  if (!row) throw new HttpError(401, "Account not found.", "unauthenticated");
  return row;
}

export async function saveApiKey(userId: string, apiKey: string): Promise<void> {
  await sql`
    update users set api_key_enc = ${encryptSecret(apiKey)}, api_key_last4 = ${apiKey.slice(-4)}
     where id = ${userId}`;
}

export async function removeApiKey(userId: string): Promise<void> {
  await sql`update users set api_key_enc = null, api_key_last4 = null where id = ${userId}`;
}

export async function setChatModel(userId: string, model: string): Promise<void> {
  if (!CHAT_MODELS.some((m) => m.id === model)) throw new HttpError(400, "Unknown model.", "bad_model");
  await sql`update users set chat_model = ${model} where id = ${userId}`;
}

/**
 * The user's own OpenRouter key, decrypted for one request. Null if none is saved. A key that
 * cannot be decrypted (the server's APP_ENCRYPTION_KEY changed since it was saved) is reported to
 * the user, who can save it again.
 */
export async function getApiKey(userId: string): Promise<string | null> {
  const [row] = await sql<{ apiKeyEnc: string | null }[]>`select api_key_enc from users where id = ${userId}`;
  if (!row?.apiKeyEnc) return null;
  try {
    return decryptSecret(row.apiKeyEnc);
  } catch {
    throw new HttpError(400, KEY_UNREADABLE, "api_key_unreadable");
  }
}

export async function requireApiKey(userId: string): Promise<string> {
  const key = await getApiKey(userId);
  if (!key) throw new HttpError(400, "Add your OpenRouter API key in Settings to ask questions.", "no_api_key");
  return key;
}
