'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useDiaBrain } from '@/lib/diabrain';
import { Icon } from './icons';
import { ThemeToggle } from './theme-toggle';

/** Sections de l'accueil : chaque lien pointe vers une ancre qui existe dans `app/page.tsx`. */
const NAV = [
  { href: '/#modules', label: 'Modules' },
  { href: '/#parcours', label: 'Parcours' },
  { href: '/#offres', label: 'Offres' },
  { href: '/connexion', label: 'Se connecter' },
];

const APP_NAV = [
  { href: '/mon-espace', label: 'Mon espace' },
  { href: '/stocks', label: 'Stocks' },
  { href: '/sacs', label: 'Sacs' },
  { href: '/rappels', label: 'Rappels' },
  { href: '/voyages', label: 'Voyages' },
  { href: '/coffre-fort', label: 'Coffre-fort' },
];

/** À droite de l'en-tête sur grand écran, dans le menu sur téléphone. */
const TOOLS = [
  { href: '/notifications', label: 'Notifications', icon: 'bell' },
  { href: '/reglages', label: 'Réglages', icon: 'settings' },
] as const;

function Unread({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span className="count">
      {count}
      <span className="visually-hidden"> non lues</span>
    </span>
  );
}

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const { status, unread } = useDiaBrain();
  const signedIn = status === 'ready';

  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header
      className="site-header"
      data-scrolled={scrolled || undefined}
      data-app={signedIn || undefined}
    >
      <div className="site-header__inner">
        <Link href="/" className="wordmark" aria-label="DiaBrain, accueil">
          DiaBrain.
        </Link>

        <nav className="site-nav" aria-label={signedIn ? 'Modules' : 'Sections'}>
          <ul id="menu-principal" data-open={open || undefined}>
            {(signedIn ? APP_NAV : NAV).map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={pathname === item.href ? 'page' : undefined}
                  onClick={() => setOpen(false)}
                >
                  {item.label}
                </Link>
              </li>
            ))}
            {signedIn &&
              TOOLS.map((t) => (
                <li key={t.href} className="menu-only">
                  <Link href={t.href} aria-current={pathname === t.href ? 'page' : undefined}>
                    {t.label}
                    {t.href === '/notifications' && <Unread count={unread} />}
                  </Link>
                </li>
              ))}
            <li className="menu-only">
              <ThemeToggle withLabel />
            </li>
          </ul>
        </nav>

        <div className="site-header__actions">
          {signedIn ? (
            TOOLS.map((t) => (
              <Link
                key={t.href}
                href={t.href}
                className="icon-button header-tool"
                aria-current={pathname === t.href ? 'page' : undefined}
              >
                <Icon name={t.icon} />
                <span className="visually-hidden">{t.label}</span>
                {t.href === '/notifications' && <Unread count={unread} />}
              </Link>
            ))
          ) : (
            <ThemeToggle className="header-tool" />
          )}
          <button
            ref={menuButton}
            type="button"
            className="icon-button menu-button"
            aria-expanded={open}
            aria-controls="menu-principal"
            onClick={() => setOpen((v) => !v)}
          >
            <span className="visually-hidden">{open ? 'Fermer le menu' : 'Ouvrir le menu'}</span>
            <Icon name={open ? 'close' : 'menu'} />
          </button>
          <Link href="/urgence" className="button button--urgent">
            <Icon name="emergency" />
            <span className="wide-only">Carte d&apos;urgence</span>
            <span className="phone-only">Urgence</span>
          </Link>
        </div>
      </div>
    </header>
  );
}
