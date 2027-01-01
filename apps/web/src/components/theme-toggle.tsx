'use client';

import { useEffect, useState } from 'react';
import { Icon } from './icons';

type Theme = 'light' | 'dark';

function currentTheme(): Theme {
  const forced = document.documentElement.dataset.theme;
  if (forced === 'light' || forced === 'dark') return forced;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Bascule clair / sombre. Sans choix enregistré, le thème suit le réglage du système. */
export function ThemeToggle({
  withLabel = false,
  className = '',
}: {
  withLabel?: boolean;
  className?: string;
}) {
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
      <Icon name={dark ? 'moon' : 'sun'} />
    </button>
  );
}
