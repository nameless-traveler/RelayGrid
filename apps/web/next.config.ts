import type { NextConfig } from 'next';

import { loadWebConfiguration } from './src/environment';
import { apiRewrites, securityHeaders, unloggedRequests } from './src/gateway';

const nextConfig: NextConfig = {
  // The footprint of the app is small, and the X-Powered-By header tells
  // visitors nothing they need.
  poweredByHeader: false,
  reactStrictMode: true,
  // The app has no images to resize. With no pattern, `/_next/image` refuses
  // every address at once; Next.js would log what a caller put there.
  images: { localPatterns: [] },
  // `next dev` logs each request; not the ones that carry a token.
  logging: { incomingRequests: { ignore: unloggedRequests } },

  async headers() {
    return [{ source: '/:path*', headers: securityHeaders() }];
  },

  // `next build` calls this once and bakes the result into the build output, so
  // API_INTERNAL_URL must be set when the app is built (a missing or malformed
  // value fails the build). Setting it only when the server starts changes
  // nothing. See docs/adr/0009-serve-web-and-api-from-one-origin.md.
  async rewrites() {
    const { API_INTERNAL_URL } = loadWebConfiguration(process.env);

    return apiRewrites(API_INTERNAL_URL);
  },
};

export default nextConfig;
