export default {
  devIndicators: false,
  experimental: { proxyTimeout: 180000 },
  poweredByHeader: false,
  async rewrites() {
    return [
      { source: "/api/:path*", destination: "http://127.0.0.1:8000/:path*" },
    ];
  },
};
