import { z } from "zod";
import type { ModelOption } from "@doclens/shared";

const Env = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(4000),
  /** Runtime connection. This role does NOT own the tables, so row-level security applies to it. */
  DATABASE_URL: z.string().url(),
  /** Owner connection, used only for migrations. Falls back to DATABASE_URL in dev. */
  MIGRATION_DATABASE_URL: z.string().url().optional(),
  /**
   * 32 bytes, base64. Encrypts users' OpenRouter keys at rest. Required in production; in
   * development one is generated into STORAGE_DIR on first start, so `docker compose up` works
   * without a .env file.
   */
  APP_ENCRYPTION_KEY: z.string().min(40).optional(),
  /** Origin of the web app; state-changing requests from any other origin are rejected. */
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  STORAGE_DIR: z.string().default("./storage"),
  MODEL_CACHE_DIR: z.string().default("./.model-cache"),
  MAX_UPLOAD_MB: z.coerce.number().default(30),
  MAX_DOCUMENTS_PER_USER: z.coerce.number().default(200),
  OPENROUTER_BASE_URL: z.string().url().default("https://openrouter.ai/api/v1"),
  DEFAULT_CHAT_MODEL: z.string().default("google/gemini-4-neon"),
  UTILITY_MODEL: z.string().default("google/gemini-4-hydrogen"),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  LOG_LEVEL: z.string().default("info"),
});

const parsed = Env.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment:", z.treeifyError(parsed.error));
  process.exit(1);
}

const env = parsed.data;

export const config = {
  ...env,
  isProd: env.NODE_ENV === "production",
  cookieSecure: env.COOKIE_SECURE ?? env.NODE_ENV === "production",
  maxUploadBytes: env.MAX_UPLOAD_MB * 1024 * 1024,
};

/**
 * Models a user may pick for answers (OpenRouter ids). An allow-list rather than free text,
 * so the answer prompt and citation checks are only ever run against models we have tried.
 */
export const CHAT_MODELS: ModelOption[] = [
  { id: "google/gemini-4-neon", label: "Gemini 4 Neon", note: "Default. Most careful with citations." },
  { id: "google/gemini-4-hydrogen", label: "Gemini 4 Hydrogen", note: "About half the price, slightly less precise." },
  { id: "google/gemini-3.8-flash", label: "Gemini 3.8 Flash", note: "Cheapest and fastest." },
];

export const EMBEDDING = {
  model: "Xenova/bge-small-en-v1.5",
  dimensions: 384,
  /** bge models expect this prefix on queries, but not on passages. */
  queryPrefix: "Represent this sentence for searching relevant passages: ",
} as const;
