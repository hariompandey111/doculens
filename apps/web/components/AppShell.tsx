"use client";

import { FileText, LogOut, Menu, MessageSquarePlus, MessagesSquare, Settings, Trash2, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import type { ConversationDTO, UserDTO } from "@doclens/shared";
import { api, ApiError, fetcher } from "@/lib/api";
import { Logo, LogoMark } from "./Logo";

interface Shell {
  user: UserDTO;
  /** Bumped by "New chat", so the chat screen starts empty even if it is already showing. */
  chatKey: number;
}

const ShellContext = createContext<Shell | null>(null);
export const useShell = () => useContext(ShellContext)!;

const NAV = [
  { href: "/", label: "Chat", icon: MessagesSquare },
  { href: "/documents", label: "Documents", icon: FileText },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [chatKey, setChatKey] = useState(0);
  const [open, setOpen] = useState(false);
  const { data, error } = useSWR<{ user: UserDTO }>("/api/auth/me", fetcher, { shouldRetryOnError: false });
  const signedOut = error instanceof ApiError && error.status === 401;

  useEffect(() => {
    if (signedOut) router.replace("/login");
  }, [signedOut, router]);
  useEffect(() => setOpen(false), [path]);

  async function signOut() {
    await api("/api/auth/logout", { method: "POST" });
    // A full page load clears everything this account had in the browser's memory.
    window.location.assign("/login");
  }

  if (!data || signedOut) {
    return (
      <div className="grid h-full place-items-center">
        <div className="flex flex-col items-center gap-3 text-sm text-ink-500">
          <LogoMark className="size-9 animate-pulse" />
          {error && !signedOut ? "The server is not reachable. Reload to try again." : "Loading…"}
        </div>
      </div>
    );
  }

  const newChat = () => setChatKey((k) => k + 1);

  return (
    <ShellContext.Provider value={{ user: data.user, chatKey }}>
      <div className="flex h-full">
        {open && <div className="fixed inset-0 z-30 animate-fade bg-ink-950/30 backdrop-blur-[2px] md:hidden" onClick={() => setOpen(false)} />}
        <aside
          className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-ink-200/70 bg-paper transition-transform duration-300 md:static md:translate-x-0 ${open ? "translate-x-0 shadow-lift" : "-translate-x-full"}`}
        >
          <div className="flex items-center justify-between px-5 pt-5 pb-4">
            <Link href="/" onClick={newChat}>
              <Logo />
            </Link>
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100 md:hidden" aria-label="Close menu">
              <X className="size-4" />
            </button>
          </div>

          <div className="px-3">
            <Link
              href="/"
              onClick={newChat}
              className="flex h-10 items-center gap-2 rounded-xl bg-white px-3 text-sm font-medium text-ink-900 shadow-soft ring-1 ring-ink-200 transition hover:ring-iris-300"
            >
              <MessageSquarePlus className="size-4 text-iris-600" aria-hidden />
              New question
            </Link>
          </div>

          <nav className="mt-4 space-y-0.5 px-3">
            {NAV.map((item) => {
              const active = item.href === "/" ? path === "/" || path.startsWith("/chat") : path.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => item.href === "/" && newChat()}
                  aria-current={active ? "page" : undefined}
                  className={`flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm transition ${active ? "bg-iris-50 font-medium text-iris-700" : "text-ink-700 hover:bg-ink-100"}`}
                >
                  <item.icon className={`size-4 ${active ? "text-iris-600" : "text-ink-400"}`} aria-hidden />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <Conversations />

          <div className="flex items-center gap-2.5 border-t border-ink-200/70 px-4 py-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-ink-900 text-xs font-semibold text-white uppercase">
              {data.user.email[0]}
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px] text-ink-700" title={data.user.email}>
              {data.user.email}
            </span>
            <button
              type="button"
              onClick={signOut}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-ink-500 transition hover:bg-ink-100 hover:text-ink-900"
            >
              <LogOut className="size-3.5" aria-hidden />
              Sign out
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center gap-3 border-b border-ink-200/70 bg-paper px-4 py-2.5 md:hidden">
            <button type="button" onClick={() => setOpen(true)} className="rounded-lg p-1.5 text-ink-700 hover:bg-ink-100" aria-label="Open menu">
              <Menu className="size-5" />
            </button>
            <Logo />
          </header>
          <div className="min-h-0 flex-1">{children}</div>
        </div>
      </div>
    </ShellContext.Provider>
  );
}

function Conversations() {
  const path = usePathname();
  const { mutate } = useSWRConfig();
  const { data } = useSWR<{ conversations: ConversationDTO[] }>("/api/conversations", fetcher);
  const activeId = path.startsWith("/chat/") ? path.split("/")[2] : undefined;

  async function remove(id: string) {
    await api(`/api/conversations/${id}`, { method: "DELETE" });
    if (id === activeId) window.location.assign("/");
    else await mutate("/api/conversations");
  }

  return (
    <nav aria-label="Past conversations" className="mt-6 flex min-h-0 flex-1 flex-col">
      <p className="px-6 pb-1.5 text-[11px] font-semibold tracking-[0.08em] text-ink-400 uppercase">Recent</p>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {data && !data.conversations.length && <p className="px-3 py-1 text-[13px] text-ink-400">Your questions will appear here.</p>}
        <ul className="space-y-0.5">
          {data?.conversations.map((c) => (
            <li key={c.id} className={`group flex items-center rounded-lg transition ${c.id === activeId ? "bg-ink-100" : "hover:bg-ink-100/70"}`}>
              <Link href={`/chat/${c.id}`} className={`min-w-0 flex-1 truncate px-3 py-2 text-[13px] ${c.id === activeId ? "font-medium text-ink-950" : "text-ink-700"}`}>
                {c.title}
              </Link>
              <button
                type="button"
                onClick={() => remove(c.id)}
                aria-label={`Delete conversation ${c.title}`}
                className="mr-1 rounded-md p-1.5 text-ink-400 opacity-0 transition group-hover:opacity-100 hover:bg-white hover:text-red-600 focus:opacity-100"
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
