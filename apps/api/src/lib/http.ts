import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { logger } from "./logger.js";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    /** Extra fields the client needs to act on the error. */
    public details?: Record<string, string>,
  ) {
    super(message);
  }
}

export const notFound = (what = "Not found") => new HttpError(404, what, "not_found");
export const badRequest = (msg: string, code = "bad_request") => new HttpError(400, msg, code);

/**
 * Rejects state-changing requests that a browser sent from another site. Session cookies are
 * SameSite=Lax as well; this is the second check.
 *
 * Sec-Fetch-Site is set by the browser and cannot be forged by a page, so it decides when
 * present. It is only sent on https and localhost; otherwise the Origin header is compared
 * with the configured web origin. Non-browser clients send neither, and they cannot carry a
 * victim's cookies.
 */
export function originCheck(allowedOrigin: string): RequestHandler {
  return (req, _res, next) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    const site = req.get("sec-fetch-site");
    const origin = req.get("origin");
    const allowed = site ? site === "same-origin" || site === "none" : !origin || origin === allowedOrigin;
    next(allowed ? undefined : new HttpError(403, "Cross-site request blocked.", "bad_origin"));
  };
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (res.headersSent) {
    logger.error({ err, path: req.path }, "error after headers sent");
    res.end();
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code, ...err.details });
    return;
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    const where = first?.path.length ? `${first.path.join(".")}: ` : "";
    res.status(400).json({ error: `${where}${first?.message ?? "Invalid request"}`, code: "invalid_input" });
    return;
  }
  if (err?.name === "MulterError") {
    const tooBig = err.code === "LIMIT_FILE_SIZE";
    res.status(tooBig ? 413 : 400).json({
      error: tooBig ? "That file is too large." : "Upload one file at a time.",
      code: tooBig ? "too_large" : "bad_upload",
    });
    return;
  }
  // Body-parser errors carry their own status codes.
  const status = typeof err?.status === "number" ? err.status : typeof err?.statusCode === "number" ? err.statusCode : 500;
  if (status >= 500) logger.error({ err, path: req.path }, "unhandled error");
  const message = status >= 500 ? "Something went wrong on our side." : (err.message ?? "Bad request");
  res.status(status).json({ error: message, code: err?.code });
};
