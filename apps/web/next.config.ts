import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@nomaps/domain', '@nomaps/db', '@nomaps/ai', '@nomaps/ui'],
};

export default nextConfig;

