import type { NextConfig } from 'next';

const internalApiOrigin = process.env.INTERNAL_API_ORIGIN ?? 'http://127.0.0.1:4000';

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  transpilePackages: ['@chick-city/shared', '@chick-city/ui'],
  poweredByHeader: false,
  // Socket.IO requests use a trailing slash (/socket.io/?EIO=4...), which must reach the API unchanged.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      {
        source: '/api/v1/:path*',
        destination: `${internalApiOrigin}/api/v1/:path*`,
      },
      {
        source: '/socket.io/',
        destination: `${internalApiOrigin}/socket.io/`,
      },
    ];
  },
};

export default nextConfig;
