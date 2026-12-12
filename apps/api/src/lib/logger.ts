import pino from "pino";

/**
 * One logger for API and worker. Document text, questions and answers are never logged:
 * they are the user's private content. Log ids and counts instead.
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: {
    paths: ["req.headers.cookie", "req.headers.authorization", "apiKey", "*.apiKey", "password", "*.password"],
    remove: true,
  },
  transport: process.env.NODE_ENV === "development" || !process.env.NODE_ENV ? { target: "pino-pretty", options: { singleLine: true } } : undefined,
});
