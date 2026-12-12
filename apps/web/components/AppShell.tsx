"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import useSWR from "swr";
import type { UserDTO } from "@doclens/shared";
import { api, ApiError, fetcher } from "@/lib/api";

interface Shell {
  user: UserDTO;
  /** Bumped by "New chat", so the chat screen starts empty even if it is already showing. */
  chatKey: number;
}

const ShellContext = createContext<Shell | null>(null);
export const useShell = () => useContext(ShellContext)!;

const NAV = [
  { href: "/", label: "Chat" },
  { href: "/documents", label: "Documents" },
  { href: "/settings", label: "Settings" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [chatKey, setChatKey] = useState(0);
  const { data, error } = useSWR<{ user: UserDTO }>("/api/auth/me", fetcher, { shouldRetryOnError: false });
  const signedOut = error instanceof ApiError && error.status === 401;

  useEffect(() => {
    if (signedOut) router.replace("/login");
  }, [signedOut, router]);

  async function signOut() {
    await api("/api/auth/logout", { method: "POST" });
    // A full page load clears everything this account had in the browser's memory.
    window.location.assign("/login");
  }

  if (!data || signedOut) {
    return (
      <p className="p-6 text-sm text-stone-500">{error && !signedOut ? "The server is not reachable. Reload to try again." : "Loading…"}</p>
    );
  }

  return (
    <ShellContext.Provider value={{ user: data.user, chatKey }}>
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-4 border-b border-stone-200 bg-white px-4 py-2">
          <span className="font-semibold">DocLens</span>
          <nav className="flex gap-1">
            {NAV.map((item) => {
              const active = item.href === "/" ? path === "/" || path.startsWith("/chat") : path.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => item.href === "/" && setChatKey((k) => k + 1)}
                  className={`rounded-md px-3 py-1 text-sm ${active ? "bg-indigo-50 font-medium text-indigo-800" : "text-stone-600 hover:bg-stone-100"}`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <span className="ml-auto hidden text-sm text-stone-500 sm:inline">{data.user.email}</span>
          <button type="button" onClick={signOut} className="ml-auto whitespace-nowrap text-sm text-stone-600 underline sm:ml-0">
            Sign out
          </button>
        </header>
        <div className="min-h-0 flex-1">{children}</div>
      </div>
    </ShellContext.Provider>
  );
}
