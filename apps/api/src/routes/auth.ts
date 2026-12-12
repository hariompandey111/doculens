import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { endSession, requireUser, SESSION_COOKIE, startSession, currentUser } from "../auth/sessions.js";
import { config } from "../config.js";
import { sql, withUser } from "../db/client.js";
import { HttpError } from "../lib/http.js";
import { authenticate, createUser, getUser, toUserDTO, verifyPassword } from "../services/users.js";
import { deleteFiles } from "../services/storage.js";

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: config.AUTH_RATE_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many attempts. Try again in a few minutes.", code: "rate_limited" },
});

/**
 * A second limit per account. Behind a proxy the client address can be forged or shared, so
 * guessing one account's password is capped whatever address the attempts claim to be from.
 */
const perEmailLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: config.AUTH_RATE_LIMIT,
  keyGenerator: (req) => `login:${String(req.body?.email ?? "").trim().toLowerCase().slice(0, 254)}`,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many attempts for this account. Try again in a few minutes.", code: "rate_limited" },
});

const Credentials = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
  password: z.string().min(10, "Use at least 10 characters.").max(200),
});

authRouter.post("/signup", authLimiter, async (req, res) => {
  const { email, password } = Credentials.parse(req.body);
  const user = await createUser(email, password);
  await startSession(res, user.id);
  res.status(201).json({ user: toUserDTO(user) });
});

authRouter.post("/login", authLimiter, perEmailLimiter, async (req, res) => {
  const { email, password } = z.object({ email: z.string().trim().toLowerCase(), password: z.string().max(200) }).parse(req.body);
  const user = await authenticate(email, password);
  if (!user) throw new HttpError(401, "Email or password is incorrect.", "bad_credentials");
  await startSession(res, user.id);
  res.json({ user: toUserDTO(user) });
});

authRouter.post("/logout", async (req, res) => {
  await endSession(req.cookies?.[SESSION_COOKIE], res);
  res.status(204).end();
});

authRouter.get("/me", requireUser, async (req, res) => {
  res.json({ user: toUserDTO(await getUser(currentUser(req).id)) });
});

/**
 * Deletes the account and everything in it. Rows go by ON DELETE CASCADE from users; files are
 * removed after the commit (and by the orphan sweep if that fails).
 */
authRouter.post("/delete-account", authLimiter, requireUser, async (req, res) => {
  const { password } = z.object({ password: z.string().max(200) }).parse(req.body);
  const me = currentUser(req);
  const user = await getUser(me.id);
  if (!(await verifyPassword(user, password))) {
    throw new HttpError(401, "Password is incorrect.", "bad_credentials");
  }
  const keys = await withUser(me.id, async (tx) =>
    (await tx<{ storageKey: string }[]>`select storage_key from document_versions where storage_key is not null`).map((r) => r.storageKey),
  );
  await sql`delete from users where id = ${me.id}`;
  await deleteFiles(keys);
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.status(204).end();
});
