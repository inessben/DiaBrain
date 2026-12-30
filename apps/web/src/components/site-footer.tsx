import Link from 'next/link';
import { MEDICAL_DISCLAIMER } from '@diabrain/core';
import { LegalLinks } from './legal';

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container site-footer__top">
        <p className="site-footer__disclaimer">{MEDICAL_DISCLAIMER}</p>
        <nav aria-label="Pied de page">
          <ul className="site-footer__links">
            <li>
              <Link href="/#modules">Modules</Link>
            </li>
            <li>
              <Link href="/#parcours">Parcours</Link>
            </li>
            <li>
              <Link href="/#offres">Offres</Link>
            </li>
            <li>
              <Link href="/#principes">Principes</Link>
            </li>
            <li>
              <Link href="/urgence">Carte d&apos;urgence</Link>
            </li>
          </ul>
        </nav>
      </div>
      <p className="site-footer__wordmark container" aria-hidden="true">
        DiaBrain<span className="dot">.</span>
      </p>
      <div className="container site-footer__bottom">
        <nav aria-label="Informations légales">
          <LegalLinks />
        </nav>
        <a href="#contenu">Revenir en haut</a>
      </div>
    </footer>
  );
}
