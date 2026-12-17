import type { NextConfig } from 'next';

const config: NextConfig = {
  // o1js ships WASM and worker threads; it must be loaded by Node, not bundled.
  // @premortem/core is external too so it resolves to its built `dist`.
  serverExternalPackages: ['o1js', '@premortem/core'],
  poweredByHeader: false,
  // the transaction JSON never leaves memory: keep proxies and CDNs from caching responses
  async headers() {
    return [{ source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] }];
  },
};

export default config;
