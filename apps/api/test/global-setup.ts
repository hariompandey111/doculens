import postgres from "postgres";
import { migrate } from "../src/db/migrate.js";

const admin = process.env.TEST_ADMIN_DATABASE_URL ?? "postgres://postgres:postgres-local-only@localhost:5433";
const owner = process.env.TEST_OWNER_DATABASE_URL ?? "postgres://doclens_owner:owner-local-only@localhost:5433";

/** Creates an empty doclens_test database, set up exactly like the real one. */
export default async function setup() {
  const root = postgres(`${admin}/postgres`, { max: 1, onnotice: () => {} });
  try {
    await root`drop database if exists doclens_test with (force)`;
    await root`create database doclens_test owner doclens_owner`;
  } catch (err) {
    throw new Error(`Tests need the database from "docker compose up -d db". ${(err as Error).message}`);
  } finally {
    await root.end();
  }
  const db = postgres(`${admin}/doclens_test`, { max: 1, onnotice: () => {} });
  await db.unsafe(`
    create extension if not exists vector;
    create extension if not exists citext;
    revoke all on schema public from public;
    grant all on schema public to doclens_owner;`);
  await db.end();
  await migrate(`${owner}/doclens_test`, () => {});
}
