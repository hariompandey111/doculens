import { afterAll, beforeAll, expect, it } from "vitest";
import { signUp, startTestApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  process.env.AUTH_RATE_LIMIT = "5";
  process.env.CHAT_RATE_LIMIT = "2";
  app = await startTestApp();
});
afterAll(async () => {
  await app.close();
});

it("limits questions per user", async () => {
  const c = app.client();
  await signUp(c);
  await c.put("/api/settings/api-key", { apiKey: "sk-or-v1-test-abcdefghijklmnop" });
  const statuses = [];
  for (let i = 0; i < 3; i++) statuses.push((await c.post("/api/chat", { question: "hello there" })).status);
  expect(statuses).toEqual([200, 200, 429]);
});

it("limits password guesses against one account, even from forged addresses", async () => {
  const { email } = await signUp(app.client());
  const statuses = [];
  for (let i = 0; i < 7; i++) {
    const res = await app.client().request("POST", "/api/auth/login", { email, password: `guess ${i}` }, { "X-Forwarded-For": `10.0.0.${i}` });
    statuses.push(res.status);
  }
  expect(statuses.at(-1)).toBe(429);
});
