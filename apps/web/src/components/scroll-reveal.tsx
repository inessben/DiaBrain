'use client';

import { useEffect } from 'react';

/** Ce qui apparaît au défilement. `rise` : le texte monte derrière un masque ; sinon, fondu.
 * `last` : en bout de page, il ne peut pas monter jusqu'au seuil et apparaît dès qu'il est visible. */
const TARGETS: { selector: string; rise?: boolean; last?: boolean }[] = [
  { selector: '.facts > div' },
  { selector: '.statement' },
  { selector: '.intro-row' },
  { selector: '.journeys' },
  { selector: '.urgent-block .title', rise: true },
  { selector: '.urgent-block__center > :not(.title)' },
  { selector: '.urgent-block__facts > li' },
  { selector: '#offres .split > div' },
  { selector: '.split__side > .title', rise: true },
  { selector: '.split__side > :not(.title)' },
  { selector: '.questions > details' },
  { selector: '.register-card' },
  { selector: '.site-footer__name', rise: true, last: true },
];

/** Part de l'écran à franchir, depuis le bas, avant d'apparaître. */
const TRIGGER = 0.1;

/**
 * Apparitions de l'accueil. La page arrive visible : seul ce script masque ce qui est encore sous
 * l'écran. Sans lui, ou avec les mouvements réduits, tout reste affiché.
 */
export function ScrollReveal() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const reveal: IntersectionObserverCallback = (entries, observer) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        target.setAttribute('data-reveal', 'in');
        observer.unobserve(target);
      }
    };
    // La marge haute, immense, compte aussi ce qu'un lien vers une section a fait sauter.
    const observers = [TRIGGER, 0].map(
      (t) => new IntersectionObserver(reveal, { rootMargin: `100000px 0px -${t * 100}% 0px` }),
    );
    const [atTrigger, atEdge] = observers;
    const hidden: HTMLElement[] = [];
    for (const { selector, rise, last } of TARGETS) {
      for (const el of document.querySelectorAll<HTMLElement>(selector)) {
        if (el.getBoundingClientRect().top < window.innerHeight * (1 - TRIGGER)) continue;
        const rank = [...(el.parentElement?.children ?? [])].indexOf(el);
        el.style.setProperty('--rank', String(rank));
        el.dataset.reveal = 'wait';
        if (rise) el.dataset.rise = '';
        hidden.push(el);
        (last ? atEdge : atTrigger)?.observe(el);
      }
    }
    return () => {
      for (const observer of observers) observer.disconnect();
      // Le pied de page survit au changement de page : il ne doit pas rester masqué.
      for (const el of hidden) {
        el.style.removeProperty('--rank');
        delete el.dataset.reveal;
        delete el.dataset.rise;
      }
    };
  }, []);
  return null;
}
