/** @type {import('next').NextConfig} */

import { createRequire } from "module";
const require = createRequire(import.meta.url);

const CopyPlugin = require('copy-webpack-plugin');

// Set NEXT_PUBLIC_DEPLOY_TARGET=cloudflare to build a static export for Cloudflare Workers
// (see wrangler.jsonc). Unset (e.g. on Vercel), the build is unchanged.
const isCloudflare = process.env.NEXT_PUBLIC_DEPLOY_TARGET === 'cloudflare';

const nextConfig = {
  webpack: (config, { isServer }) => {
    if (!isServer) {
      // Replace 'fs' with an empty module on the client-side
      config.resolve.fallback = { fs: false };

      config.plugins.push(
        new CopyPlugin({
          patterns: [
            { from: 'public/blsjs.wasm', to: 'static/chunks' }
          ],
        })
      );
    }

    config.externals.push('pino-pretty', 'lokijs', 'encoding')
    return config;
  },
  ...(isCloudflare && {
    output: 'export',
    images: { unoptimized: true },
  }),
  // Static export doesn't support rewrites; Cloudflare uses public/_redirects instead.
  ...(!isCloudflare && { async rewrites() {
    return [
      {
        source: '/:path*/blsjs.wasm',
        destination: '/blsjs.wasm',
      }
    ]
  } }),
};

export default nextConfig;
