import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { startFakeOpenRouter } from "./fake-openrouter.js";

/**
 * Starts the real app on a random port with a fake model provider. Source modules are imported
 * only after the environment is set, because config is read at import time.
 */
export async function startTestApp() {
  const fake = await startFakeOpenRouter();
  process.env.OPENROUTER_BASE_URL = fake.url;
  const { createApp } = await import("../src/app.js");
  const { sql } = await import("../src/db/client.js");
  const server: Server = await new Promise((resolve) => {
    const s = createApp().listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    fake,
    sql,
    client: () => new Client(base),
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await fake.close();
      await sql.end({ timeout: 5 });
    },
  };
}

export class Client {
  cookie = "";
  constructor(private base: string) {}

  async request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const isForm = body instanceof FormData;
    const res = await fetch(this.base + path, {
      method,
      headers: {
        ...(body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}),
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie().find((c) => c.startsWith("dl_session="));
    if (set) this.cookie = set.split(";")[0]!;
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON (file download, event stream) */
    }
    return { status: res.status, json, text, headers: res.headers, setCookie: set };
  }

  get = (path: string) => this.request("GET", path);
  post = (path: string, body?: unknown) => this.request("POST", path, body);
  put = (path: string, body?: unknown) => this.request("PUT", path, body);
  patch = (path: string, body?: unknown) => this.request("PATCH", path, body);
  del = (path: string) => this.request("DELETE", path);
}

let counter = 0;
export async function signUp(client: Client, name = "user") {
  const email = `${name}-${Date.now()}-${++counter}@example.test`;
  const password = "correct horse battery";
  const res = await client.post("/api/auth/signup", { email, password });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${res.text}`);
  return { email, password, id: res.json.user.id as string };
}
