import type { NextConfig } from 'next';
import * as path from 'node:path';
import * as fs from 'node:fs';

// Load root .env.local in monorepo environment
const envCandidates = [
  path.resolve(process.cwd(), '.env.local'),
  path.resolve(process.cwd(), '../../.env.local'),
  path.resolve(process.cwd(), '../.env.local'),
];
for (const cand of envCandidates) {
  if (fs.existsSync(cand)) {
    for (const line of fs.readFileSync(cand, 'utf-8').split(/\r?\n/)) {
      const match = line.trim().match(/^([A-Z0-9_]+)=(.*)$/);
      if (match && !process.env[match[1]]) {
        let val = match[2].trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        process.env[match[1]] = val;
      }
    }
  }
}

const nextConfig: NextConfig = {
  transpilePackages: ['@nomaps/domain', '@nomaps/db', '@nomaps/ai', '@nomaps/ui', '@nomaps/search'],
  devIndicators: false,
};

export default nextConfig;
