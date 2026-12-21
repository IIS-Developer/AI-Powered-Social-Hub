/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@social-hub/shared'],
  experimental: {
    optimizePackageImports: ['antd', '@ant-design/icons'],
  },
  webpack: (config) => {
    config.resolve.alias.canvas = false;
    return config;
  },
  async rewrites() {
    const apiOrigin = (process.env.INTERNAL_API_BASE_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');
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
    return [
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
