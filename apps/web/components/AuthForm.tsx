"use client";

import { ArrowRight, BadgeCheck, FileSearch, Lock, SearchX } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { Logo } from "./Logo";
import { Button, ErrorNote, Field, inputClass } from "./ui";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api(`/api/auth/${mode}`, { method: "POST", body: { email: data.get("email"), password: data.get("password") } });
      // A full page load, so nothing cached for a previous account survives in this tab.
      window.location.assign(signup ? "/settings" : "/");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-full lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className="paper-grain flex flex-col px-6 py-8 sm:px-12">
        <Logo />
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <h1 className="font-display text-4xl tracking-tight text-ink-950">{signup ? "Create your account" : "Welcome back"}</h1>
          <p className="mt-2 text-[15px] text-ink-500">
            {signup ? "Ask questions about your own documents, and see where every answer comes from." : "Sign in to your documents."}
          </p>
          {/* method="post": if submitted before the page is interactive, the password must not land in the URL. */}
          <form method="post" onSubmit={submit} className="mt-8 space-y-4">
            <Field label="Email">
              <input name="email" type="email" required autoComplete="email" className={inputClass} placeholder="you@company.com" />
            </Field>
            <Field label="Password" hint={signup ? "At least 10 characters." : undefined}>
              <input
                name="password"
                type="password"
                required
                minLength={signup ? 10 : undefined}
                autoComplete={signup ? "new-password" : "current-password"}
                className={inputClass}
              />
            </Field>
            <ErrorNote>{error}</ErrorNote>
            <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
              {signup ? "Sign up" : "Sign in"}
              {!busy && <ArrowRight className="size-4" aria-hidden />}
            </Button>
          </form>
          <p className="mt-6 text-sm text-ink-500">
            {signup ? "Already have an account? " : "New here? "}
            <Link href={signup ? "/login" : "/signup"} className="font-medium text-iris-700 underline-offset-4 hover:underline">
              {signup ? "Sign in" : "Create an account"}
            </Link>
          </p>
        </div>
        <p className="text-xs text-ink-400">Your documents are visible only to you.</p>
      </section>

      <aside className="relative hidden overflow-hidden bg-ink-950 lg:block" aria-hidden>
        <div className="absolute inset-0 bg-[radial-gradient(800px_500px_at_80%_0%,rgb(109_93_240/0.45),transparent_60%),radial-gradient(700px_500px_at_0%_100%,rgb(212_160_90/0.18),transparent_60%)]" />
        <div className="relative flex h-full flex-col justify-center px-14 py-16">
          <p className="font-display text-5xl leading-[1.05] tracking-tight text-white">
            Answers you can <em className="text-iris-300">check.</em>
          </p>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-ink-300">
            Every sentence is matched to a passage in your files before you see it. If your documents don&apos;t say, DocLens tells you.
          </p>

          <div className="mt-10 max-w-md rotate-[-0.6deg] rounded-2xl bg-white/95 p-5 shadow-lift ring-1 ring-white/20 backdrop-blur">
            <p className="text-sm text-ink-500">How much notice do we give to end the hosting contract?</p>
            <p className="mt-3 text-[15px] leading-relaxed text-ink-900">
              The customer may terminate for convenience with 90 days of written notice
              <span className="mx-1 inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-iris-100 px-1 text-[11px] font-semibold text-iris-700">1</span>
              and an early termination fee of 25% of the remaining fees applies
              <span className="mx-1 inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-iris-100 px-1 text-[11px] font-semibold text-iris-700">1</span>.
            </p>
            <div className="mt-4 flex items-center justify-between border-t border-ink-100 pt-3">
              <span className="inline-flex items-center gap-1.5 text-xs text-ink-500">
                <FileSearch className="size-3.5" /> Services agreement · page 2
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
                <BadgeCheck className="size-3.5" /> Verified
              </span>
            </div>
          </div>

          <ul className="mt-10 grid max-w-md gap-3 text-sm text-ink-200">
            {[
              [BadgeCheck, "Cited to the exact passage and page"],
              [SearchX, "Says “I couldn't find this” instead of guessing"],
              [Lock, "Private to your account. Delete means gone."],
            ].map(([Icon, text]) => {
              const I = Icon as typeof Lock;
              return (
                <li key={text as string} className="flex items-center gap-3">
                  <span className="grid size-7 place-items-center rounded-lg bg-white/10 ring-1 ring-white/10">
                    <I className="size-3.5 text-iris-200" />
                  </span>
                  {text as string}
                </li>
              );
            })}
          </ul>
        </div>
      </aside>
    </main>
  );
}
