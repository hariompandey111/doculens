// Container entry point on Render. Prepares the database and disk, then runs the web server,
// API and worker side by side. If any of them exits, the container exits and Render restarts it.
import { spawn } from "node:child_process";
import { chownSync, mkdirSync } from "node:fs";
import postgres from "postgres";
import { migrate } from "./dist/db/migrate.js";

const APP_ROLE = "doclens_app"; // the role the migrations grant to; must not own the tables
const log = (msg) => console.log(`[start] ${msg}`);

function fail(msg) {
  console.error(`[start] ${msg}`);
  process.exit(1);
}

const ownerUrl = process.env.DATABASE_URL;
const appPassword = process.env.APP_DB_PASSWORD;
const storage = process.env.STORAGE_DIR ?? "/data/storage";
if (!ownerUrl) fail("DATABASE_URL is not set. In render.yaml it comes from the database.");
if (!appPassword) fail("APP_DB_PASSWORD is not set. In render.yaml it is generated.");
if (!process.env.APP_ENCRYPTION_KEY) fail("APP_ENCRYPTION_KEY is not set. In render.yaml it is generated.");

/**
 * The database user Render creates owns the tables, and owners are not subject to row-level
 * security. So the app connects as a separate role. If that role cannot be created, we stop:
 * running as the owner would drop the database-level wall between users' data.
 */
async function prepareDatabase() {
  const sql = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  try {
    await sql`create extension if not exists vector`;
    await sql`create extension if not exists citext`;
    const [existing] = await sql`select 1 from pg_roles where rolname = ${APP_ROLE}`;
    const template = existing ? `ALTER ROLE ${APP_ROLE} LOGIN PASSWORD %L` : `CREATE ROLE ${APP_ROLE} LOGIN PASSWORD %L`;
    const [{ stmt }] = await sql`select format(${template}::text, ${appPassword}::text) as stmt`;
    await sql.unsafe(stmt);
    const [role] = await sql`select rolsuper, rolbypassrls from pg_roles where rolname = ${APP_ROLE}`;
    if (role.rolsuper || role.rolbypassrls) fail(`Role ${APP_ROLE} bypasses row-level security. Refusing to start.`);
  } catch (err) {
    if (err.code === "42501") {
      fail(
        `The database user may not create the restricted role "${APP_ROLE}" (${err.message}). ` +
          `Create it once by hand with a superuser, with the password in APP_DB_PASSWORD, then redeploy.`,
      );
    }
    throw err;
  } finally {
    await sql.end();
  }
  await migrate(ownerUrl, (m) => log(m));
}

function appUrl() {
  const url = new URL(ownerUrl);
  url.username = APP_ROLE;
  url.password = appPassword;
  return url.toString();
}

function prepareDisk() {
  mkdirSync(storage, { recursive: true });
  // The disk is mounted as root; the app runs as "node" (uid/gid 1000 in the Node image).
  if (process.getuid?.() === 0) chownSync(storage, 1000, 1000);
}

const children = [];
function run(name, args, env, cwd) {
  const asNode = process.getuid?.() === 0 ? { uid: 1000, gid: 1000 } : {};
  const child = spawn(process.execPath, args, { cwd, env, stdio: "inherit", ...asNode });
  child.on("exit", (code, signal) => {
    log(`${name} exited (${signal ?? code}); stopping the container`);
    for (const c of children) if (c !== child) c.kill("SIGTERM");
    setTimeout(() => process.exit(code || 1), 3000).unref();
  });
  children.push(child);
}

await prepareDatabase();
prepareDisk();

const backend = {
  ...process.env,
  NODE_ENV: "production",
  DATABASE_URL: appUrl(), // never the owner connection
  STORAGE_DIR: storage,
  WEB_ORIGIN: process.env.WEB_ORIGIN || process.env.RENDER_EXTERNAL_URL || "http://localhost:10000",
  COOKIE_SECURE: process.env.COOKIE_SECURE ?? "true",
  TRUST_PROXY: process.env.TRUST_PROXY ?? "1",
  PORT: "4000",
  HOME: "/tmp",
};
delete backend.APP_DB_PASSWORD;
delete backend.MIGRATION_DATABASE_URL;

run("api", ["dist/server.js"], backend, "/app/apps/api");
run("worker", ["dist/worker.js"], backend, "/app/apps/api");
// The web server gets no secrets at all.
run(
  "web",
  ["apps/web/server.js"],
  { PATH: process.env.PATH, NODE_ENV: "production", HOSTNAME: "0.0.0.0", PORT: process.env.PORT || "10000", HOME: "/tmp", NEXT_TELEMETRY_DISABLED: "1" },
  "/web",
);

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    log(`${signal}: stopping`);
    for (const c of children) c.kill("SIGTERM");
  });
}
