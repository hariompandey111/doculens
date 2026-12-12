import { createHash, randomBytes } from "node:crypto";
import type { RequestHandler, Response } from "express";
import { config } from "../config.js";
import { sql } from "../db/client.js";
import { HttpError } from "../lib/http.js";

export const SESSION_COOKIE = "dl_session";
const SESSION_DAYS = 30;
const RENEW_WHEN_DAYS_LEFT = 7;

export interface AuthUser {
  id: string;
  email: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function setCookie(res: Response, token: string, expires: Date) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function startSession(res: Response, userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await sql`insert into sessions (token_hash, user_id, expires_at) values (${hashToken(token)}, ${userId}, ${expires})`;
  setCookie(res, token, expires);
}

export async function endSession(token: string | undefined, res: Response): Promise<void> {
  if (token) await sql`delete from sessions where token_hash = ${hashToken(token)}`;
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}

/** Resolves the session cookie to a user, or answers 401. */
export const requireUser: RequestHandler = async (req, res, next) => {
  const token: string | undefined = req.cookies?.[SESSION_COOKIE];
  if (!token) return next(new HttpError(401, "Please sign in.", "unauthenticated"));
  const rows = await sql<{ userId: string; email: string; expiresAt: Date }[]>`
    select s.user_id, u.email, s.expires_at
      from sessions s join users u on u.id = s.user_id
     where s.token_hash = ${hashToken(token)} and s.expires_at > now()`;
  const row = rows[0];
  if (!row) {
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    return next(new HttpError(401, "Your session has expired. Please sign in again.", "unauthenticated"));
  }
  if (row.expiresAt.getTime() - Date.now() < RENEW_WHEN_DAYS_LEFT * 86_400_000) {
    const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
    await sql`update sessions set expires_at = ${expires} where token_hash = ${hashToken(token)}`;
    setCookie(res, token, expires);
  }
  req.user = { id: row.userId, email: row.email };
  next();
};

export function currentUser(req: { user?: AuthUser }): AuthUser {
  if (!req.user) throw new HttpError(401, "Please sign in.", "unauthenticated");
  return req.user;
}
