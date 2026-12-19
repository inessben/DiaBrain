'use client';

import { useEffect, useState } from 'react';

type Theme = 'light' | 'dark';

function currentTheme(): Theme {
  const forced = document.documentElement.dataset.theme;
  if (forced === 'light' || forced === 'dark') return forced;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Bascule clair / sombre. Sans choix enregistré, le thème suit le réglage du système. */
export function ThemeToggle({ withLabel = false, className = '' }: { withLabel?: boolean; className?: string }) {
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    setTheme(currentTheme());
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setTheme(currentTheme());
    media.addEventListener('change', onChange);
    // Deux boutons existent (en-tête et menu mobile) : ils restent synchronisés.
    window.addEventListener('diabrain-theme', onChange);
    return () => {
      media.removeEventListener('change', onChange);
      window.removeEventListener('diabrain-theme', onChange);
    };
  }, []);

  function toggle() {
    const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('diabrain-theme', next);
    } catch {
      // Stockage indisponible (navigation privée) : le choix vaut pour cette page seulement.
    }
    window.dispatchEvent(new Event('diabrain-theme'));
  }

  const dark = theme === 'dark';
  return (
    <button
      type="button"
      className={`${withLabel ? 'theme-row' : 'icon-button'} ${className}`.trim()}
      onClick={toggle}
      aria-pressed={dark}
    >
      <span className={withLabel ? undefined : 'visually-hidden'}>Thème sombre</span>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        {dark ? (
          <path
            d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"
            fill="currentColor"
          />
        ) : (
          <g stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none">
            <circle cx="12" cy="12" r="4.2" />
            <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
          </g>
        )}
      </svg>
    </button>
  );
}
