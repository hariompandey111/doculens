import { sql } from "./db/client.js";
import { warmUp } from "./ingest/embed.js";
import { housekeeping, runNextJob } from "./jobs.js";
import { logger } from "./lib/logger.js";
import { assertEncryptionReady } from "./lib/secret-box.js";

/**
 * Background worker: indexes uploaded versions and writes document summaries. A separate process
 * from the API because embedding is CPU-bound and would stall chat requests. Work is claimed with
 * FOR UPDATE SKIP LOCKED, so several workers can run side by side.
 */

let stopping = false;
const IDLE_MS = 1000;

async function main() {
  assertEncryptionReady();
  logger.info("worker: loading embedding model");
  await warmUp();
  logger.info("worker: ready");
  await housekeeping();
  const timer = setInterval(housekeeping, 60 * 60_000);

  while (!stopping) {
    let worked = false;
    try {
      worked = await runNextJob();
    } catch (err) {
      logger.error({ err }, "worker job failed");
    }
    if (!worked) await new Promise((r) => setTimeout(r, IDLE_MS));
  }
  clearInterval(timer);
  await sql.end({ timeout: 5 });
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    logger.info({ signal }, "worker: finishing current job, then stopping");
    stopping = true;
  });
}

main().catch((err) => {
  logger.fatal({ err }, "worker crashed");
  process.exit(1);
});
