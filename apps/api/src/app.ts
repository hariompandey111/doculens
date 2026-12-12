import cookieParser from "cookie-parser";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { config } from "./config.js";
import { requireUser } from "./auth/sessions.js";
import { sql } from "./db/client.js";
import { errorHandler, notFound, originCheck } from "./lib/http.js";
import { logger } from "./lib/logger.js";
import { authRouter } from "./routes/auth.js";
import { chatRouter, conversationsRouter } from "./routes/chat.js";
import { documentsRouter } from "./routes/documents.js";
import { settingsRouter } from "./routes/settings.js";

export function createApp(): Express {
  const app = express();
  app.set("trust proxy", config.TRUST_PROXY);
  app.disable("x-powered-by");

  app.use(
    pinoHttp({
      logger,
      // Method, path and status only: no headers, bodies or query strings.
      serializers: {
        req: (req: { method: string; url: string }) => ({ method: req.method, path: req.url.split("?")[0] }),
        res: (res: { statusCode: number }) => ({ status: res.statusCode }),
      },
      autoLogging: { ignore: (req) => req.url === "/api/health" },
    }),
  );
  app.use(helmet());
  app.use(cookieParser());
  app.use(originCheck(config.WEB_ORIGIN));
  app.use(express.json({ limit: "64kb" }));
  // Everything the API returns is private: nothing may be cached by browsers or proxies, so
  // that a deleted document does not live on in a cache.
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  app.get("/api/health", async (_req, res) => {
    await sql`select 1`;
    res.json({ ok: true });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/settings", requireUser, settingsRouter);
  app.use("/api/documents", requireUser, documentsRouter);
  app.use("/api/chat", requireUser, chatRouter);
  app.use("/api/conversations", requireUser, conversationsRouter);

  app.use("/api", (_req, _res, next) => next(notFound()));
  app.use(errorHandler);
  return app;
}
