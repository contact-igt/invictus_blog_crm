import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Lets an isolated second dev server use its own build directory beside the primary one.
  distDir: process.env.NEXT_DIST_DIR || '.next'
};

export default nextConfig;

