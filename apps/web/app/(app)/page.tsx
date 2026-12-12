"use client";

import { useShell } from "@/components/AppShell";
import { Chat } from "@/components/Chat";

export default function NewChatPage() {
  const { chatKey } = useShell();
  return <Chat key={chatKey} />;
}
