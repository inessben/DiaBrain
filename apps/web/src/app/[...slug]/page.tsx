import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FEATURES, PLAN_LABELS } from '@diabrain/core';

type Props = { params: Promise<{ slug: string[] }> };

function findFeature(slug: string[]) {
  const path = `/${slug.join('/')}`;
  return FEATURES.find((f) => f.path === path);
}

export function generateStaticParams() {
  return FEATURES.map((f) => ({ slug: f.path.slice(1).split('/') }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const feature = findFeature((await params).slug);
  return { title: feature?.name ?? 'Introuvable' };
}

/** Page provisoire de chaque module, remplacée au fil de son implémentation. */
export default async function FeaturePage({ params }: Props) {
  const feature = findFeature((await params).slug);
  if (!feature) notFound();

  return (
    <article className="card">
      <h1>{feature.name}</h1>
      <p>{feature.summary}</p>
      <span className="badge">Offre : {PLAN_LABELS[feature.minPlan]}</span>
      <p style={{ marginTop: 16 }}>Module en cours de construction.</p>
    </article>
  );
}
