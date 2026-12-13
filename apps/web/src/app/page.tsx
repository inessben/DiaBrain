import Link from 'next/link';
import { FEATURES, PLAN_LABELS } from '@diabrain/core';

export default function HomePage() {
  return (
    <>
      <p className="lead">
        Toute l&apos;organisation de votre diabète de type 1 au même endroit, pour alléger la charge
        mentale du quotidien.
      </p>
      <div className="grid">
        {FEATURES.map((feature) => (
          <Link key={feature.id} href={feature.path} className="card">
            <h2>{feature.name}</h2>
            <p>{feature.summary}</p>
            {feature.minPlan === 'plus' && <span className="badge">{PLAN_LABELS.plus}</span>}
          </Link>
        ))}
      </div>
    </>
  );
}
