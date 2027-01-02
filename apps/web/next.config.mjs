/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@social-hub/shared'],
  serverExternalPackages: ['@whiskeysockets/baileys', 'ws', 'bufferutil', 'utf-8-validate'],
  experimental: {
    optimizePackageImports: ['antd', '@ant-design/icons'],
  },
  webpack: (config) => {
    config.resolve.alias.canvas = false;
    return config;
  },
  async rewrites() {
    const raw = process.env.INTERNAL_API_BASE_URL;
    if (process.env.VERCEL && !raw) {
      // Vercel Services (root vercel.json) routes /api/v1/* directly to the backend service.
      return [];
    }
    const trimmed = String(raw || '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/\/api\/v1\/?$/i, '')
      .replace(/\/+$/, '');
    const apiOrigin = raw === undefined ? 'http://127.0.0.1:4000' : trimmed;
    if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(apiOrigin)) {
      if (trimmed) {
        console.warn('[next.config] Skipping /api/v1 rewrite because INTERNAL_API_BASE_URL is not a valid http(s) URL.');
      }
      return [];
    }
    return [
      {
        source: '/api/v1/:path*',
        destination: `${apiOrigin}/api/v1/:path*`,
      },
    ];
  },
  async headers() {
    const noStoreHeaders = [
      { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, private' },
      { key: 'Pragma', value: 'no-cache' },
      { key: 'Expires', value: '0' },
    ];
    const securityHeaders = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
      { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
      {
        key: 'Content-Security-Policy-Report-Only',
        value:
          "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://res.cloudinary.com; connect-src 'self' wss: https:; font-src 'self' data:; frame-ancestors 'none'",
      },
    ];
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: '/dashboard/:path*', headers: noStoreHeaders },
      { source: '/super-admin/:path*', headers: noStoreHeaders },
      { source: '/dynamic-fields/:path*', headers: noStoreHeaders },
      { source: '/users/:path*', headers: noStoreHeaders },
      { source: '/contacts/:path*', headers: noStoreHeaders },
      { source: '/whatsapp/:path*', headers: noStoreHeaders },
      { source: '/template-studio/:path*', headers: noStoreHeaders },
      { source: '/pdf-delivery/:path*', headers: noStoreHeaders },
      { source: '/reports/:path*', headers: noStoreHeaders },
      { source: '/database-design/:path*', headers: noStoreHeaders },
    ];
  },
};

export default nextConfig;
