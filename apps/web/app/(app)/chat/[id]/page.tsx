"use client";

import { useParams } from "next/navigation";
import { Chat } from "@/components/Chat";

export default function ConversationPage() {
  const { id } = useParams<{ id: string }>();
  return <Chat key={id} initialId={id} />;
}
