import type { MetadataRoute } from 'next';

/** Manifeste PWA : DiaBrain s'installe sur l'écran d'accueil. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'DiaBrain',
    short_name: 'DiaBrain',
    description: "L'assistant du quotidien pour les personnes vivant avec un diabète de type 1.",
    lang: 'fr',
    start_url: '/',
    display: 'standalone',
    background_color: '#f7f8fb',
    theme_color: '#3b5bdb',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}
