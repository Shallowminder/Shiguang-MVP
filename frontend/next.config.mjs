// Backend address for the /api proxy. Read when `next build` runs and baked into the build
// (see docs/FRONTEND.md "后端地址"); `next dev` reads it at start.
const API_URL = process.env.SHIGUANG_API_URL || "http://127.0.0.1:8000";

export default {
  devIndicators: false,
  experimental: { proxyTimeout: 180000 },
  poweredByHeader: false,
  async redirects() {
    // The old "我的记忆" page merged into 时光记录.
    return [{ source: "/memory", destination: "/records", permanent: false }];
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/:path*` }];
  },
};
