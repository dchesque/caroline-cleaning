import type { NextConfig } from "next";

// Only this project's public storage may go through /_next/image (any other *.supabase.co would
// let strangers make the server resize their images). Empty list when the URL is not set.
const SUPABASE_PUBLIC_PATH = "/storage/v1/object/public/";
const supabaseHost = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname;
  } catch {
    return "";
  }
})();

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  compress: true,
  poweredByHeader: false,

  // typescript only reads next.config.ts at build time; the standalone server has the config inlined
  // (__NEXT_PRIVATE_STANDALONE_CONFIG), so keep it out of the image.
  outputFileTracingExcludes: {
    "*": ["**/node_modules/typescript/**/*"],
  },

  typescript: {
    // ⚠️ Apenas temporariamente se necessário
    ignoreBuildErrors: false,
  },

  // Experimental: usar Node.js runtime no middleware
  experimental: {
    // Se disponível na sua versão do Next.js
  },

  images: {
    remotePatterns: supabaseHost
      ? [{ protocol: "https", hostname: supabaseHost, pathname: `${SUPABASE_PUBLIC_PATH}**` }]
      : [],
    formats: ["image/avif", "image/webp"],
    // 31 days. Uploads get unique names; replacing a file in public/images needs a new name.
    minimumCacheTTL: 2678400,
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-DNS-Prefetch-Control", value: "on" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },

  async redirects() {
    return [
      { source: "/admin/mensagens/:path*", destination: "/admin/chat-logs", permanent: false },
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.chesquecleaning.com" }],        destination: "https://chesquecleaning.com/:path*",        permanent: true,
      },
    ];
  },

  logging: {
    fetches: {
      fullUrl: process.env.NODE_ENV === "development",
    },
  },
};

export default nextConfig;
