import type { NextConfig } from 'next';

const LOCAL_API = 'http://localhost:4000';
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? LOCAL_API;
const storageUrl = process.env.STORAGE_PUBLIC_URL;
if (apiUrl.startsWith('https://') && !storageUrl) {
  // Sans elle, la CSP bloquerait en silence l'envoi de documents au coffre-fort.
  throw new Error('STORAGE_PUBLIC_URL est requise : origine des URL signées du stockage S3.');
}

/**
 * Le site ne parle qu'à l'API et au stockage des documents : un script injecté ne pourrait pas
 * envoyer la session ailleurs. Les scripts autorisés sont listés page par page dans une balise
 * `meta`, écrite après la compilation (`scripts/csp.mjs`) car leurs empreintes en dépendent.
 */
const csp = [
  `connect-src 'self' ${new URL(apiUrl).origin} ${new URL(storageUrl ?? 'http://localhost:9000').origin}`,
  "img-src 'self' data:",
  "style-src 'self'",
  "font-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "media-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  experimental: { optimizePackageImports: ['@phosphor-icons/react/dist/ssr'] },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          // Le serveur de développement a besoin d'eval, de styles en ligne et d'un WebSocket.
          ...(process.env.NODE_ENV === 'production'
            ? [{ key: 'Content-Security-Policy', value: csp }]
            : []),
        ],
      },
    ];
  },
};

export default nextConfig;
