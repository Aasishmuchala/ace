import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  // server/ builds on its own: nothing under lib/ or app/ imports a file outside this folder.
  // The root is pinned because a lockfile higher up the disk would otherwise be taken as the workspace root.
  turbopack: { root: path.resolve(import.meta.dirname) },
  outputFileTracingRoot: path.resolve(import.meta.dirname),
};

export default config;
