import { join } from "node:path";
import type { NextConfig } from "next";

/**
 * The browser only ever talks to this server: /api is proxied to the Express API, so the
 * session cookie is same-origin and there is no CORS. API_URL is read when the app is built.
 */
const apiUrl = process.env.API_URL ?? "http://localhost:4000";
const dev = process.env.NODE_ENV === "development";

// No third-party scripts, images or connections: an answer built from someone else's document
// has no way to send anything out of the page.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  `connect-src 'self'${dev ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: join(import.meta.dirname, "../.."),
  poweredByHeader: false,
  experimental: {
    // Long answers stream for more than the 30 s default.
    proxyTimeout: 180_000,
    // Proxied request bodies are cut off at 10 MB by default, which hangs larger uploads.
    // Keep this above the API's MAX_UPLOAD_MB, which does the real limiting.
    proxyClientMaxBodySize: "32mb",
  },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
  async headers() {
    return [
      {
        // Not /api: the API sets its own headers, and this policy would block the PDF viewer.
        source: "/((?!api/).*)",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default nextConfig;
