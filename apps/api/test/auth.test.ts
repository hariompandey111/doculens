import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signUp, startTestApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  app = await startTestApp();
});
afterAll(async () => {
  await app.close();
});

describe("accounts", () => {
  it("signs up, keeps a session in an httpOnly cookie, and signs out", async () => {
    const c = app.client();
    const res = await c.post("/api/auth/signup", { email: "Person@Example.test", password: "long enough password" });
    expect(res.status).toBe(201);
    expect(res.json.user.email).toBe("person@example.test");
    expect(res.setCookie).toMatch(/HttpOnly/i);
    expect(res.setCookie).toMatch(/SameSite=Lax/i);
    expect((await c.get("/api/auth/me")).status).toBe(200);

    const stolen = c.cookie;
    await c.post("/api/auth/logout");
    const reuse = app.client();
    reuse.cookie = stolen;
    expect((await reuse.get("/api/auth/me")).status).toBe(401);
  });

  it("never stores the session token or the password as given", async () => {
    const c = app.client();
    const { id, password } = await signUp(c);
    const token = c.cookie.split("=")[1]!;
    const [session] = await app.sql`select token_hash from sessions where user_id = ${id}`;
    const [user] = await app.sql`select password_hash from users where id = ${id}`;
    expect(session!.tokenHash).not.toContain(token);
    expect(user!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user!.passwordHash).not.toContain(password);
  });

  it("rejects duplicates, short passwords and wrong credentials without saying which part was wrong", async () => {
    const c = app.client();
    const { email } = await signUp(c);
    expect((await app.client().post("/api/auth/signup", { email, password: "another long one" })).status).toBe(409);
    expect((await app.client().post("/api/auth/signup", { email: "x@example.test", password: "short" })).status).toBe(400);
    const wrong = await app.client().post("/api/auth/login", { email, password: "not the password" });
    const unknown = await app.client().post("/api/auth/login", { email: "nobody@example.test", password: "not the password" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.json.error).toBe(unknown.json.error);
  });

  it("requires a session for protected routes", async () => {
    expect((await app.client().get("/api/settings/models")).status).toBe(401);
    expect((await app.client().get("/api/auth/me")).status).toBe(401);
  });

  it("blocks state-changing requests from other sites", async () => {
    const c = app.client();
    await signUp(c);
    const byOrigin = await c.request("POST", "/api/auth/logout", undefined, { Origin: "https://evil.example" });
    const byFetchSite = await c.request("POST", "/api/auth/logout", undefined, { "Sec-Fetch-Site": "cross-site" });
    expect(byOrigin.status).toBe(403);
    expect(byFetchSite.status).toBe(403);
    expect((await c.get("/api/auth/me")).status).toBe(200);
  });
});

describe("bring your own key", () => {
  it("checks the key, stores it encrypted and never sends it back", async () => {
    const c = app.client();
    const { id } = await signUp(c);

    const bad = await c.put("/api/settings/api-key", { apiKey: "sk-or-v1-invalid-000000000000" });
    expect(bad.status).toBe(400);
    expect(bad.json.code).toBe("invalid_key");

    const key = "sk-or-v1-test-abcdefghijklmnop1234";
    const good = await c.put("/api/settings/api-key", { apiKey: key });
    expect(good.status).toBe(200);
    expect(good.json.user).toMatchObject({ hasApiKey: true, apiKeyLast4: "1234" });
    expect(good.text).not.toContain(key);
    expect((await c.get("/api/auth/me")).text).not.toContain(key);
    const [row] = await app.sql`select api_key_enc from users where id = ${id}`;
    expect(row!.apiKeyEnc).not.toContain("abcdefghijklmnop");

    const removed = await c.del("/api/settings/api-key");
    expect(removed.json.user.hasApiKey).toBe(false);
  });

  it("only accepts models from the allow-list", async () => {
    const c = app.client();
    await signUp(c);
    expect((await c.put("/api/settings/model", { model: "someone/else" })).status).toBe(400);
    const ok = await c.put("/api/settings/model", { model: "google/gemini-4-hydrogen" });
    expect(ok.json.user.chatModel).toBe("google/gemini-4-hydrogen");
  });
});

describe("account deletion", () => {
  it("needs the password, then removes the account and its sessions", async () => {
    const c = app.client();
    const { id, password } = await signUp(c);
    expect((await c.post("/api/auth/delete-account", { password: "wrong password!" })).status).toBe(401);
    expect((await c.post("/api/auth/delete-account", { password })).status).toBe(204);
    expect((await app.sql`select 1 from users where id = ${id}`).length).toBe(0);
    expect((await app.sql`select 1 from sessions where user_id = ${id}`).length).toBe(0);
  });
});
