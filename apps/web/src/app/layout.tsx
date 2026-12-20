import type { Metadata, Viewport } from 'next';
import { Atkinson_Hyperlegible_Next } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';
import './app.css';
import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';
import { Runtime, TabBar } from '@/components/app/runtime';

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
  appleWebApp: { capable: true, title: 'DiaBrain', statusBarStyle: 'default' },
  icons: { icon: '/icon.svg', apple: '/apple-touch-icon.png' },
};

export const viewport: Viewport = {
  // Plein écran sur iPhone : la barre du bas tient compte de la zone de geste.
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f7fb' },
    { media: '(prefers-color-scheme: dark)', color: '#0a1422' },
  ],
};

/** Thème et session connus avant le premier affichage : aucun flash de thème ni de présentation. */
const bootScript = `try{var d=document.documentElement.dataset,t=localStorage.getItem('diabrain-theme'),s=localStorage.getItem('diabrain-session');if(t==='light'||t==='dark')d.theme=t;if(s)d.session=s}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr" className={sans.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: bootScript }} />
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
        <TabBar />
        <Runtime />
      </body>
    </html>
  );
}
