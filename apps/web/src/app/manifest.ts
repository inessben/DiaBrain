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
    background_color: '#f4f7fb',
    theme_color: '#1f48c7',
    // Icône provisoire en attendant le logo définitif (DESIGN.md, « Logo »).
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}
