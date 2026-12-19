'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  FEATURE_GROUP_LABELS,
  FEATURES,
  PLAN_LABELS,
  type FeatureGroup,
} from '@diabrain/core';

/** La carte d'urgence a sa propre section sur l'accueil : elle ne se perd pas dans la liste. */
const GROUPS: FeatureGroup[] = ['daily', 'outings', 'documents', 'family'];

export function ModuleIndex() {
  const [filter, setFilter] = useState<FeatureGroup | 'all'>('all');
  const visible = filter === 'all' ? GROUPS : GROUPS.filter((g) => g === filter);

  return (
    <div className="module-index">
      <div className="chips" role="group" aria-label="Filtrer les modules">
        {(['all', ...GROUPS] as const).map((g) => (
          <button
            key={g}
            type="button"
            className="chip"
            aria-pressed={filter === g}
            onClick={() => setFilter(g)}
          >
            {g === 'all' ? 'Tous' : FEATURE_GROUP_LABELS[g]}
          </button>
        ))}
      </div>

      <div className="module-groups" aria-live="polite">
        {visible.map((group) => (
          <section key={group} className="module-group" aria-labelledby={`groupe-${group}`}>
            <h3 id={`groupe-${group}`} className="module-group__title">
              {FEATURE_GROUP_LABELS[group]}
            </h3>
            <ul className="module-list">
              {FEATURES.filter((f) => f.group === group).map((feature) => (
                <li key={feature.id}>
                  <Link href={feature.path} className="module-row">
                    <span className="module-row__name">{feature.name}</span>
                    <span className="module-row__summary">{feature.summary}</span>
                    <span
                      className={`module-row__plan${feature.minPlan === 'plus' ? ' module-row__plan--plus' : ''}`}
                    >
                      {feature.minPlan === 'plus' ? PLAN_LABELS.plus : 'Offre gratuite'}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
