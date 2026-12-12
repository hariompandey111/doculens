"use client";

import { Check, KeyRound, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import type { ModelOption, UserDTO } from "@doclens/shared";
import { useShell } from "@/components/AppShell";
import { Button, ErrorNote, inputClass } from "@/components/ui";
import { api, fetcher } from "@/lib/api";

function Section({ icon, title, tone = "default", children }: { icon: React.ReactNode; title: string; tone?: "default" | "danger"; children: React.ReactNode }) {
  return (
    <section className={`rounded-2xl bg-white p-5 shadow-soft ring-1 sm:p-6 ${tone === "danger" ? "ring-red-200/80" : "ring-ink-200/70"}`}>
      <div className="mb-4 flex items-center gap-3">
        <span className={`grid size-9 place-items-center rounded-xl ${tone === "danger" ? "bg-red-50 text-red-600" : "bg-iris-50 text-iris-600"}`}>{icon}</span>
        <h2 className={`text-[15px] font-semibold ${tone === "danger" ? "text-red-800" : "text-ink-950"}`}>{title}</h2>
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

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
    <div className="paper-grain h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl space-y-5 px-4 py-8 sm:px-8 sm:py-10">
        <header className="mb-2">
          <h1 className="font-display text-4xl tracking-tight text-ink-950">Settings</h1>
          <p className="mt-1 text-[15px] text-ink-500">Your key, your model, your data.</p>
        </header>

        <Section icon={<KeyRound className="size-4" />} title="OpenRouter API key">
          <p className="text-sm leading-relaxed text-ink-500">
            DocLens uses your own key to index your documents and to write answers and summaries. It is checked, stored encrypted and never shown again. Create one at{" "}
            <a className="font-medium text-iris-700 hover:underline" href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">
              openrouter.ai/keys
            </a>
            .
          </p>
          <div className={`flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm ring-1 ${user.hasApiKey ? "bg-emerald-50 text-emerald-900 ring-emerald-200/80" : "bg-amber-50 text-amber-900 ring-amber-200/80"}`}>
            {user.hasApiKey ? <ShieldCheck className="size-4 shrink-0" aria-hidden /> : <ShieldAlert className="size-4 shrink-0" aria-hidden />}
            {user.hasApiKey ? (
              <span>
                A key ending in <code className="rounded bg-white/70 px-1.5 py-0.5 font-mono text-xs">{user.apiKeyLast4}</code> is saved.
              </span>
            ) : (
              <span>No key saved yet. You can upload documents now: they are indexed once you save a key, and then you can ask questions.</span>
            )}
          </div>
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
              placeholder={user.hasApiKey ? "Replace with a new key…" : "sk-or-v1-…"}
              autoComplete="off"
              aria-label="OpenRouter API key"
              className={`${inputClass} font-mono`}
            />
            <Button type="submit" variant="primary" loading={busy && !!key} disabled={!key}>
              Save
            </Button>
          </form>
          {user.hasApiKey && (
            <button
              type="button"
              disabled={busy}
              onClick={() => change("/api/settings/api-key", "DELETE", undefined, "Key removed.")}
              className="text-[13px] font-medium text-red-700 hover:underline"
            >
              Remove key
            </button>
          )}
          <ErrorNote>{error}</ErrorNote>
          {notice && (
            <p className="flex animate-fade items-center gap-2 text-sm text-emerald-700">
              <Check className="size-4" aria-hidden />
              {notice}
              <Link href="/documents" className="font-medium underline-offset-4 hover:underline">
                Go to documents →
              </Link>
            </p>
          )}
        </Section>

        <Section icon={<Sparkles className="size-4" />} title="Answer model">
          <div className="grid gap-2">
            {models.data?.models.map((m) => {
              const active = user.chatModel === m.id;
              return (
                <label
                  key={m.id}
                  className={`flex cursor-pointer items-start gap-3 rounded-xl px-4 py-3 ring-1 transition ${active ? "bg-iris-50/70 ring-2 ring-iris-500" : "ring-ink-200 hover:ring-ink-300"}`}
                >
                  <input
                    type="radio"
                    name="model"
                    className="mt-1 accent-iris-600"
                    checked={active}
                    disabled={busy}
                    onChange={() => change("/api/settings/model", "PUT", { model: m.id }, "Model saved.")}
                  />
                  <span>
                    <span className="block text-sm font-medium text-ink-950">{m.label}</span>
                    <span className="block text-xs text-ink-500">{m.note}</span>
                  </span>
                </label>
              );
            })}
          </div>
          <p className="text-xs leading-relaxed text-ink-500">
            Your documents stay on this server. To answer a question, the few passages that match it are sent to OpenRouter, only to providers that do
            not keep prompts for training. Summaries send the document&apos;s text the same way.
          </p>
        </Section>

        <Section icon={<ShieldAlert className="size-4" />} title="Delete account" tone="danger">
          <p className="text-sm text-ink-500">Removes your documents, everything derived from them, your chats and your key. There is no undo.</p>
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
        </Section>
      </div>
    </div>
  );
}
