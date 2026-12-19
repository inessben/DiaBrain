'use client';

import Link from 'next/link';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <section className="state container" role="alert">
      <p className="kicker kicker--alert">Erreur</p>
      <h1 className="display display--page">
        Cette page n&apos;a pas pu s&apos;afficher<span className="dot">.</span>
      </h1>
      <p className="lead">
        Vos données ne sont pas concernées. Réessayez ; si le problème continue, revenez à
        l&apos;accueil.
      </p>
      <div className="actions">
        <button type="button" className="button button--primary" onClick={reset}>
          Réessayer
        </button>
        <Link href="/" className="button button--quiet">
          Revenir à l&apos;accueil
        </Link>
      </div>
    </section>
  );
}
