import Link from 'next/link';

export default function NotFound() {
  return (
    <section className="state container">
      <p className="kicker">Erreur 404</p>
      <h1 className="display display--page">
        Cette page n&apos;existe pas<span className="dot">.</span>
      </h1>
      <p className="lead">
        Le lien est peut-être ancien, ou l&apos;adresse contient une faute de frappe.
      </p>
      <div className="actions">
        <Link href="/#modules" className="button button--primary">
          Voir la liste des modules
        </Link>
        <Link href="/urgence" className="button button--quiet">
          Ouvrir la carte d&apos;urgence
        </Link>
      </div>
    </section>
  );
}
