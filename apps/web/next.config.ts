import type { NextConfig } from 'next';

const internalApiOrigin = process.env.INTERNAL_API_ORIGIN ?? 'http://127.0.0.1:4000';

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  transpilePackages: ['@chick-city/shared', '@chick-city/ui'],
  poweredByHeader: false,
  async rewrites() {
    return [
      {
        source: '/api/v1/:path*',
        destination: `${internalApiOrigin}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
