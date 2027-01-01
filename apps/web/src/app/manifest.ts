import type { MetadataRoute } from 'next';

/** Manifeste PWA : DiaBrain s'installe sur l'écran d'accueil. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'DiaBrain',
    short_name: 'DiaBrain',
    description: "L'assistant du quotidien pour les personnes vivant avec un diabète de type 1.",
    lang: 'fr',
    id: '/',
    start_url: '/mon-espace',
    scope: '/',
    display: 'standalone',
    background_color: '#f6f9fd',
    theme_color: '#1a4ff0',
    // Icône provisoire en attendant le logo définitif (DESIGN.md, « Logo »).
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    // Appui long sur l'icône : l'essentiel sans passer par l'accueil.
    shortcuts: [
      { name: "Carte d'urgence", url: '/urgence' },
      { name: 'Vérifier un sac', url: '/sacs/verification' },
      { name: 'Stocks', url: '/stocks' },
    ],
  };
}
