'use client';

import Link from 'next/link';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <section className="state container" role="alert">
      <h1 className="display display--page">Cette page n&apos;a pas pu s&apos;afficher.</h1>
      <p className="lead">
        Le problème vient de DiaBrain, pas de vous, et vos données ne sont pas touchées. Réessayez :
        le plus souvent, cela suffit.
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
