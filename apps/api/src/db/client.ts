import postgres from "postgres";
import { config } from "../config.js";

/**
 * Connection pool for the runtime role. Row-level security applies to this role, so a query
 * on tenant tables returns nothing unless it runs inside withUser().
 */
export const sql = postgres(config.DATABASE_URL, {
  max: 10,
  idle_timeout: 30,
  transform: { column: { from: postgres.toCamel } },
  onnotice: () => {},
});

export type Tx = postgres.TransactionSql;

/**
 * Runs fn in a transaction scoped to one user. Every read and write of documents, chunks,
 * conversations and messages goes through here; Postgres then filters every row by user_id,
 * so a missing WHERE clause in application code cannot leak another user's data.
 */
export async function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const result = await sql.begin(async (tx) => {
    await tx`select set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  });
  return result as T;
}

/** pgvector literal for a query parameter: '[0.1,0.2,...]'. */
export function toVector(values: ArrayLike<number>): string {
  return `[${Array.from(values, (v) => (Number.isFinite(v) ? v : 0)).join(",")}]`;
}
