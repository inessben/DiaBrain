import type { Metadata, Viewport } from 'next';
import { Atkinson_Hyperlegible_Next } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';
import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';
import { ServiceWorkerRegister } from './sw-register';

// Police conçue pour les personnes malvoyantes : chiffres et lettres proches bien distincts.
const sans = Atkinson_Hyperlegible_Next({
  subsets: ['latin', 'latin-ext'],
  variable: '--font-sans',
  display: 'swap',
  // Next n'a pas de métriques de repli pour cette police : on déclare le repli nous-mêmes.
  adjustFontFallback: false,
  fallback: ['system-ui', 'sans-serif'],
});

export const metadata: Metadata = {
  title: { default: 'DiaBrain', template: '%s · DiaBrain' },
  description: "L'assistant du quotidien pour les personnes vivant avec un diabète de type 1.",
  applicationName: 'DiaBrain',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f7fb' },
    { media: '(prefers-color-scheme: dark)', color: '#0a1422' },
  ],
};

/** Applique le thème choisi avant le premier affichage, pour éviter un flash de l'autre thème. */
const themeScript = `try{var t=localStorage.getItem('diabrain-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr" className={sans.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <a className="skip-link" href="#contenu">
          Aller au contenu
        </a>
        <SiteHeader />
        <main id="contenu" tabIndex={-1}>
          {children}
        </main>
        <SiteFooter />
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
