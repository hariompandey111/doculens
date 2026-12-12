"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { Button, ErrorNote, inputClass } from "./ui";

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
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-semibold">DocLens</h1>
        <p className="mt-1 text-sm text-stone-600">Ask questions about your own documents. Every answer shows its source.</p>
        {/* method="post": if submitted before the page is interactive, the password must not land in the URL. */}
        <form method="post" onSubmit={submit} className="mt-6 space-y-3 rounded-lg border border-stone-200 bg-white p-5">
          <h2 className="font-medium">{signup ? "Create your account" : "Sign in"}</h2>
          <label className="block text-sm">
            Email
            <input name="email" type="email" required autoComplete="email" className={`${inputClass} mt-1`} />
          </label>
          <label className="block text-sm">
            Password
            <input
              name="password"
              type="password"
              required
              minLength={signup ? 10 : undefined}
              autoComplete={signup ? "new-password" : "current-password"}
              className={`${inputClass} mt-1`}
            />
          </label>
          {signup && <p className="text-xs text-stone-500">At least 10 characters.</p>}
          <ErrorNote>{error}</ErrorNote>
          <Button type="submit" variant="primary" disabled={busy} className="w-full">
            {busy ? "Please wait…" : signup ? "Sign up" : "Sign in"}
          </Button>
        </form>
        <p className="mt-3 text-sm text-stone-600">
          {signup ? "Already have an account? " : "New here? "}
          <Link href={signup ? "/login" : "/signup"} className="font-medium text-indigo-700 underline">
            {signup ? "Sign in" : "Create an account"}
          </Link>
        </p>
      </div>
    </main>
  );
}
