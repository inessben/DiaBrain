'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useDiaBrain } from '@/lib/diabrain';
import { ThemeToggle } from './theme-toggle';

/** Sections de l'accueil : chaque lien pointe vers une ancre qui existe dans `app/page.tsx`. */
const NAV = [
  { href: '/#modules', label: 'Modules' },
  { href: '/#parcours', label: 'Parcours' },
  { href: '/#offres', label: 'Offres' },
  { href: '/#principes', label: 'Principes' },
  { href: '/connexion', label: 'Se connecter' },
];

const APP_NAV = [
  { href: '/mon-espace', label: 'Mon espace' },
  { href: '/stocks', label: 'Stocks' },
  { href: '/sacs', label: 'Sacs' },
  { href: '/rappels', label: 'Rappels' },
  { href: '/voyages', label: 'Voyages' },
  { href: '/coffre-fort', label: 'Coffre-fort' },
  { href: '/notifications', label: 'Notifications' },
  { href: '/reglages', label: 'Réglages' },
];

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
          DiaBrain
          <span className="dot" aria-hidden="true">
            .
          </span>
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
                  {item.href === '/notifications' && unread > 0 && (
                    <span className="count">
                      {unread}
                      <span className="visually-hidden"> non lues</span>
                    </span>
                  )}
                </Link>
              </li>
            ))}
            <li className="menu-only">
              <ThemeToggle withLabel />
            </li>
          </ul>
        </nav>

        <div className="site-header__actions">
          <ThemeToggle className="header-theme" />
          <button
            ref={menuButton}
            type="button"
            className="icon-button menu-button"
            aria-expanded={open}
            aria-controls="menu-principal"
            onClick={() => setOpen((v) => !v)}
          >
            <span className="visually-hidden">{open ? 'Fermer le menu' : 'Ouvrir le menu'}</span>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              {open ? (
                <path
                  d="M6 6l12 12M18 6L6 18"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              ) : (
                <path
                  d="M4 7h16M4 12h16M4 17h10"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              )}
            </svg>
          </button>
          <Link href="/urgence" className="button button--urgent">
            Carte d&apos;urgence
          </Link>
        </div>
      </div>
    </header>
  );
}
