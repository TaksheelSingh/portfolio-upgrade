import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

const baseCspDirectives = [
  "default-src 'self'",
  // Next.js App Router emits inline hydration scripts without a nonce in static/default mode.
  isProd
    ? "script-src 'self' 'unsafe-inline'"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  // ReliefRevealHero uses inline style={{ backgroundColor }} on the hero container.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  isProd ? "connect-src 'self'" : "connect-src 'self' ws: wss:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
];

const commonSecurityHeaders = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains; preload",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=(), payment=(), usb=()",
  },
];

function buildSecurityHeaders(upgradeInsecure: boolean) {
  const csp = upgradeInsecure
    ? [...baseCspDirectives, "upgrade-insecure-requests"]
    : baseCspDirectives;

  return [
    {
      key: "Content-Security-Policy",
      value: csp.join("; "),
    },
    ...commonSecurityHeaders,
  ];
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  async headers() {
    if (!isProd) {
      return [
        {
          source: "/(.*)",
          headers: buildSecurityHeaders(false),
        },
      ];
    }

    const localHostMatch = [
      {
        type: "header" as const,
        key: "host",
        value: "(?:localhost|127\\.0\\.0\\.1|\\[::1\\])(?::\\d+)?",
      },
    ];

    return [
      {
        source: "/(.*)",
        missing: localHostMatch,
        headers: buildSecurityHeaders(true),
      },
      {
        source: "/(.*)",
        has: localHostMatch,
        headers: buildSecurityHeaders(false),
      },
    ];
  },
};

export default nextConfig;
