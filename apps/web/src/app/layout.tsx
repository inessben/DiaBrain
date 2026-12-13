import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { MEDICAL_DISCLAIMER } from '@diabrain/core';
import './globals.css';
import { ServiceWorkerRegister } from './sw-register';

export const metadata: Metadata = {
  title: { default: 'DiaBrain', template: '%s · DiaBrain' },
  description: "L'assistant du quotidien pour les personnes vivant avec un diabète de type 1.",
  applicationName: 'DiaBrain',
};

export const viewport: Viewport = { themeColor: '#3b5bdb' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <div className="shell">
          <header className="header">
            <Link href="/" className="brand">
              DiaBrain
            </Link>
            <Link href="/urgence" className="emergency">
              Carte d&apos;urgence
            </Link>
          </header>
          <main>{children}</main>
          <footer className="disclaimer">{MEDICAL_DISCLAIMER}</footer>
        </div>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
