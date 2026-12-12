import { sql } from "./db/client.js";
import { processVersion } from "./ingest/process.js";
import { logger } from "./lib/logger.js";
import { sweepOrphanFiles } from "./services/storage.js";
import { summarizeDocument } from "./services/summaries.js";

/** Claims and runs one piece of background work. Returns false when there is nothing to do. */
export async function runNextJob(): Promise<boolean> {
  const [version] = await sql<{ versionId: string; userId: string }[]>`select * from claim_next_version()`;
  if (version?.versionId) {
    await processVersion(version.versionId, version.userId);
    return true;
  }
  const [summary] = await sql<{ documentId: string; userId: string }[]>`select * from claim_next_summary()`;
  if (summary?.documentId) {
    await summarizeDocument(summary.documentId, summary.userId);
    return true;
  }
  return false;
}

export async function housekeeping(): Promise<void> {
  try {
    const failed = await sql<{ failStuckVersions: number }[]>`select fail_stuck_versions()`;
    const removed = await sweepOrphanFiles();
    if (failed[0]?.failStuckVersions || removed) logger.info({ failed: failed[0]?.failStuckVersions, removed }, "housekeeping");
    await sql`delete from sessions where expires_at < now()`;
  } catch (err) {
    logger.error({ err }, "housekeeping failed");
  }
}
