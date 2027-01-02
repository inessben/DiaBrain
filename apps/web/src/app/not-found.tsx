import Link from 'next/link';

export default function NotFound() {
  return (
    <section className="state container">
      <h1 className="display display--page">Cette page est introuvable.</h1>
      <p className="lead">
        Le lien est peut-être ancien, ou l&apos;adresse contient une faute de frappe. Vos données ne
        sont pas concernées.
      </p>
      <div className="actions">
        <Link href="/" className="button button--primary">
          Revenir à l&apos;accueil
        </Link>
        <Link href="/urgence" className="button button--quiet">
          Ouvrir la carte d&apos;urgence
        </Link>
      </div>
    </section>
  );
}
