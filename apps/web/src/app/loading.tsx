export default function Loading() {
  return (
    <section className="state container" role="status" aria-live="polite">
      <span className="loader" aria-hidden="true" />
      <p className="lead">Chargement de la page…</p>
    </section>
  );
}
