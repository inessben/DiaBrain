'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { FeatureIcon } from '@/components/icons';
import { startClient, useDiaBrain } from '@/lib/diabrain';
import { keepInstallEvent } from './settings';

type SyncRegistration = ServiceWorkerRegistration & {
  sync?: { register(tag: string): Promise<void> };
};

/** Démarre le client partagé et le service worker, une fois pour toutes les pages. */
export function Runtime() {
  const { pending } = useDiaBrain();
  const waiting = pending.length > 0;

  useEffect(startClient, []);

  // Safari n'applique l'état « appuyé » des boutons que si la page écoute le toucher.
  useEffect(() => {
    const listen = () => undefined;
    document.addEventListener('touchstart', listen, { passive: true });
    return () => document.removeEventListener('touchstart', listen);
  }, []);

  useEffect(() => {
    window.addEventListener('beforeinstallprompt', keepInstallEvent);
    return () => window.removeEventListener('beforeinstallprompt', keepInstallEvent);
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  }, []);

  // Si l'application se ferme avant l'envoi, le navigateur réveille le service worker au
  // retour du réseau (Chromium ; ailleurs, l'envoi reprend à la prochaine ouverture).
  useEffect(() => {
    if (!waiting || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker
      .getRegistration()
      .then((r) => (r as SyncRegistration | undefined)?.sync?.register('diabrain-outbox'))
      .catch(() => undefined);
  }, [waiting]);

  return null;
}

const TABS = [
  { href: '/mon-espace', label: 'Accueil', icon: 'my-brain' },
  { href: '/stocks', label: 'Stocks', icon: 'stocks' },
  { href: '/sacs', label: 'Sacs', icon: 'smart-bags' },
  { href: '/sacs/verification', label: 'Vérifier', icon: 'ready-check' },
  { href: '/rappels', label: 'Rappels', icon: 'reminders' },
] as const;

/** Barre du bas sur téléphone : les écrans du quotidien. La carte d'urgence reste dans l'en-tête. */
export function TabBar() {
  const { status } = useDiaBrain();
  const pathname = usePathname();
  if (status !== 'ready') return null;
  return (
    <nav className="tab-bar" aria-label="Écrans principaux">
      <ul>
        {TABS.map((t) => {
          const active = pathname === t.href;
          return (
            <li key={t.href}>
              <Link href={t.href} aria-current={active ? 'page' : undefined}>
                <FeatureIcon id={t.icon} />
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
