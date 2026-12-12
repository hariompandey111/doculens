"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import type { ModelOption, UserDTO } from "@doclens/shared";
import { useShell } from "@/components/AppShell";
import { Button, ErrorNote, inputClass } from "@/components/ui";
import { api, fetcher } from "@/lib/api";

export default function SettingsPage() {
  const { user } = useShell();
  const { mutate } = useSWRConfig();
  const models = useSWR<{ models: ModelOption[] }>("/api/settings/models", fetcher);
  const [key, setKey] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function change(path: string, method: string, body: unknown, done: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<{ user: UserDTO }>(path, { method, body });
      await mutate("/api/auth/me", result, { revalidate: false });
      setNotice(done);
      setKey("");
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  async function deleteAccount(e: React.FormEvent) {
    e.preventDefault();
    setDeleteError("");
    try {
      await api("/api/auth/delete-account", { method: "POST", body: { password } });
      window.location.assign("/signup");
    } catch (err) {
      setDeleteError((err as Error).message);
    }
  }

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-xl space-y-6 p-4">
        <section className="space-y-3 rounded-lg border border-stone-200 bg-white p-4">
          <h2 className="font-semibold">OpenRouter API key</h2>
          <p className="text-sm text-stone-600">
            DocLens uses your own key to write answers and summaries. It is checked, stored encrypted and never shown again. Create one at{" "}
            <a className="text-indigo-700 underline" href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">
              openrouter.ai/keys
            </a>
            .
          </p>
          <p className="text-sm">
            {user.hasApiKey ? (
              <>
                A key ending in <code className="rounded bg-stone-100 px-1">{user.apiKeyLast4}</code> is saved.
              </>
            ) : (
              <span className="text-amber-800">No key saved yet.</span>
            )}
          </p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void change("/api/settings/api-key", "PUT", { apiKey: key }, "Key saved.");
            }}
          >
            <input
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="sk-or-v1-…"
              autoComplete="off"
              aria-label="OpenRouter API key"
              className={inputClass}
            />
            <Button type="submit" variant="primary" disabled={busy || !key}>
              Save
            </Button>
          </form>
          {user.hasApiKey && (
            <Button variant="danger" disabled={busy} onClick={() => change("/api/settings/api-key", "DELETE", undefined, "Key removed.")}>
              Remove key
            </Button>
          )}
          <ErrorNote>{error}</ErrorNote>
          {notice && (
            <p className="text-sm text-emerald-700">
              {notice}{" "}
              <Link href="/documents" className="underline">
                Go to documents
              </Link>
            </p>
          )}
        </section>

        <section className="space-y-3 rounded-lg border border-stone-200 bg-white p-4">
          <h2 className="font-semibold">Answer model</h2>
          <select
            value={user.chatModel}
            disabled={busy}
            onChange={(e) => change("/api/settings/model", "PUT", { model: e.target.value }, "Model saved.")}
            aria-label="Answer model"
            className={inputClass}
          >
            {models.data?.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} — {m.note}
              </option>
            ))}
          </select>
          <p className="text-xs text-stone-500">
            Your documents stay on this server. To answer a question, the few passages that match it are sent to OpenRouter, only to providers
            that do not keep prompts for training. Summaries send the document&apos;s text the same way.
          </p>
        </section>

        <section className="space-y-3 rounded-lg border border-red-200 bg-white p-4">
          <h2 className="font-semibold text-red-800">Delete account</h2>
          <p className="text-sm text-stone-600">Removes your documents, everything derived from them, your chats and your key. There is no undo.</p>
          <form className="flex gap-2" onSubmit={deleteAccount}>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your password"
              autoComplete="current-password"
              aria-label="Password"
              className={inputClass}
            />
            <Button type="submit" variant="danger" disabled={!password}>
              Delete account
            </Button>
          </form>
          <ErrorNote>{deleteError}</ErrorNote>
        </section>
      </div>
    </div>
  );
}
