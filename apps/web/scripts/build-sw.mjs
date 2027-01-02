/** Compile le service worker (TypeScript, code partagé avec les pages) vers `public/sw.js`. */
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
nextEnv.loadEnvConfig(root);

await build({
  absWorkingDir: root,
  entryPoints: ['src/sw/index.ts'],
  outfile: 'public/sw.js',
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2022',
  define: {
    BUILD_ID: JSON.stringify(Date.now().toString(36)),
    'process.env.NEXT_PUBLIC_API_URL': JSON.stringify(
      process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
    ),
  },
});
