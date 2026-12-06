import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The footprint of the app is small, and the X-Powered-By header tells
  // visitors nothing they need.
  poweredByHeader: false,
  reactStrictMode: true,
};

export default nextConfig;
