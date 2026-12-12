import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DocLens — ask your documents",
  description: "Upload documents and ask questions. Every answer shows where it came from.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="h-full">{children}</body>
    </html>
  );
}
