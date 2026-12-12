/**
 * The privacy promise, tested at the database: with the application's own connection, one
 * user's queries cannot see or change another user's rows, even with no WHERE clause at all.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signUp, startTestApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startTestApp>>;
let db: typeof import("../src/db/client.js");
let alice: string;
let bob: string;
const bobs: Record<string, string> = {};

const TABLES = ["documents", "document_versions", "chunks", "conversations", "messages", "message_citations"];

beforeAll(async () => {
  app = await startTestApp();
  db = await import("../src/db/client.js");
  alice = (await signUp(app.client(), "alice")).id;
  bob = (await signUp(app.client(), "bob")).id;

  await db.withUser(bob, async (tx) => {
    const [doc] = await tx`insert into documents (user_id, title) values (${bob}, 'Bob private') returning id`;
    const [ver] = await tx`
      insert into document_versions (document_id, user_id, version_no, filename, mime_type, size_bytes, sha256, status)
      values (${doc!.id}, ${bob}, 1, 'b.txt', 'text/plain', 1, 'x', 'ready') returning id`;
    const vector = db.toVector(Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0)));
    const [chunk] = await tx`
      insert into chunks (user_id, document_id, version_id, ordinal, kind, content, search_text, embedding)
      values (${bob}, ${doc!.id}, ${ver!.id}, 0, 'text', 'secret', 'secret', ${vector}::vector) returning id`;
    const [conv] = await tx`insert into conversations (user_id, title) values (${bob}, 'Bob chat') returning id`;
    const [msg] = await tx`
      insert into messages (conversation_id, user_id, role, content) values (${conv!.id}, ${bob}, 'assistant', 'secret answer')
      returning id`;
    await tx`
      insert into message_citations (message_id, user_id, n, chunk_id, document_id, version_id, document_title, version_no)
      values (${msg!.id}, ${bob}, 1, ${chunk!.id}, ${doc!.id}, ${ver!.id}, 'Bob private', 1)`;
    Object.assign(bobs, { document: doc!.id, conversation: conv!.id });
  });
});

afterAll(async () => {
  await app.close();
});

describe("row-level security", () => {
  it("applies to the role the app connects as", async () => {
    const [role] = await app.sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`;
    expect(role).toMatchObject({ rolsuper: false, rolbypassrls: false });
    const owned = await app.sql`
      select relname from pg_class where relname = any(${TABLES}) and pg_get_userbyid(relowner) = current_user`;
    expect(owned.length).toBe(0);
  });

  it.each(TABLES)("shows %s only to their owner", async (table) => {
    const own = await db.withUser(bob, (tx) => tx`select count(*)::int as n from ${tx(table)}`);
    const other = await db.withUser(alice, (tx) => tx`select count(*)::int as n from ${tx(table)}`);
    const anonymous = await app.sql`select count(*)::int as n from ${app.sql(table)}`;
    expect(own[0]!.n).toBe(1);
    expect(other[0]!.n).toBe(0);
    expect(anonymous[0]!.n).toBe(0);
  });

  it.each(TABLES)("does not let another user delete from %s", async (table) => {
    const res = await db.withUser(alice, (tx) => tx`delete from ${tx(table)}`);
    expect(res.count).toBe(0);
  });

  it("does not let another user update rows", async () => {
    const res = await db.withUser(alice, (tx) => tx`update documents set title = 'hacked' where id = ${bobs.document!}`);
    expect(res.count).toBe(0);
    const [doc] = await db.withUser(bob, (tx) => tx`select title from documents where id = ${bobs.document!}`);
    expect(doc!.title).toBe("Bob private");
  });

  it("does not let a user write rows that belong to someone else", async () => {
    await expect(
      db.withUser(alice, (tx) => tx`insert into documents (user_id, title) values (${bob}, 'forged')`),
    ).rejects.toThrow(/row-level security/);
    await expect(
      db.withUser(alice, (tx) => tx`
        insert into messages (conversation_id, user_id, role, content) values (${bobs.conversation!}, ${bob}, 'user', 'x')`),
    ).rejects.toThrow(/row-level security/);
  });
});
