import type { NextConfig } from 'next';
import path from 'path';

const nextConfig: NextConfig = {
  // Silenciar warning de múltiplos lockfiles (subprojeto independente em monorepo)
  outputFileTracingRoot: path.join(__dirname, '../'),
};

export default nextConfig;
