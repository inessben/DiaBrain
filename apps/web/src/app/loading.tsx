import { Icon } from '@/components/icons';

export default function Loading() {
  return (
    <section className="state container" role="status" aria-live="polite">
      <Icon name="wait" className="icon--spin" />
      <p className="lead">Chargement de la page</p>
    </section>
  );
}
