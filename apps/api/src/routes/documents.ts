import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Router, type Request, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { z } from "zod";
import { currentUser } from "../auth/sessions.js";
import { config } from "../config.js";
import { badRequest, notFound } from "../lib/http.js";
import {
  addVersion,
  createDocument,
  deleteDocument,
  getCurrentFile,
  getDocument,
  getPassage,
  listDocuments,
  renameDocument,
  requestSummary,
  retryVersion,
  type UploadedFile,
} from "../services/documents.js";
import { filePath } from "../services/storage.js";

export const documentsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1, fields: 0 },
  // Browsers send filenames as UTF-8; the default would mangle non-English names.
  defParamCharset: "utf8",
}).single("file");

const uploadLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: config.UPLOAD_RATE_LIMIT,
  keyGenerator: (req) => currentUser(req).id,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many uploads. Try again in a few minutes.", code: "rate_limited" },
});

/** Ids are checked before they reach the database: a malformed one is simply not found. */
function id(req: Request, name: string): string {
  const parsed = z.guid().safeParse(req.params[name]);
  if (!parsed.success) throw notFound();
  return parsed.data;
}

function uploaded(req: Request): UploadedFile {
  if (!req.file) throw badRequest("Choose a file to upload.");
  return { originalname: req.file.originalname, buffer: req.file.buffer };
}

const receiveFile: RequestHandler = (req, res, next) => upload(req, res, next);

documentsRouter.get("/", async (req, res) => {
  res.json({ documents: await listDocuments(currentUser(req).id) });
});

documentsRouter.post("/", uploadLimiter, receiveFile, async (req, res) => {
  const keepBoth = req.query.keepBoth === "true";
  res.status(201).json({ document: await createDocument(currentUser(req).id, uploaded(req), { keepBoth }) });
});

documentsRouter.get("/passages/:chunkId", async (req, res) => {
  res.json({ passage: await getPassage(currentUser(req).id, id(req, "chunkId")) });
});

documentsRouter.get("/:id", async (req, res) => {
  res.json({ document: await getDocument(currentUser(req).id, id(req, "id")) });
});

documentsRouter.patch("/:id", async (req, res) => {
  const { title } = z.object({ title: z.string().trim().min(1).max(200) }).parse(req.body);
  res.json({ document: await renameDocument(currentUser(req).id, id(req, "id"), title) });
});

documentsRouter.delete("/:id", async (req, res) => {
  await deleteDocument(currentUser(req).id, id(req, "id"));
  res.status(204).end();
});

documentsRouter.post("/:id/versions", uploadLimiter, receiveFile, async (req, res) => {
  res.status(201).json({ document: await addVersion(currentUser(req).id, id(req, "id"), uploaded(req)) });
});

documentsRouter.post("/:id/versions/:versionId/retry", async (req, res) => {
  res.json({ document: await retryVersion(currentUser(req).id, id(req, "id"), id(req, "versionId")) });
});

documentsRouter.post("/:id/summary", async (req, res) => {
  await requestSummary(currentUser(req).id, id(req, "id"));
  res.status(202).end();
});

/** The current version's file, only ever to its owner. */
documentsRouter.get("/:id/file", async (req, res) => {
  const file = await getCurrentFile(currentUser(req).id, id(req, "id"));
  const path = filePath(file.storageKey);
  const info = await stat(path).catch(() => null);
  if (!info) throw notFound("The file is no longer stored.");

  const isPdf = file.mimeType === "application/pdf";
  const isText = file.mimeType.startsWith("text/");
  // Uploaded files are untrusted: text is served as plain text (never rendered as HTML), Word
  // files download, and only PDFs open in the browser's own sandboxed viewer.
  res.removeHeader("Content-Security-Policy");
  if (!isPdf) res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Content-Type", isPdf ? "application/pdf" : isText ? "text/plain; charset=utf-8" : file.mimeType);
  res.setHeader("Content-Length", info.size);
  res.setHeader(
    "Content-Disposition",
    `${isPdf || isText ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
  );
  await pipeline(createReadStream(path), res);
});
