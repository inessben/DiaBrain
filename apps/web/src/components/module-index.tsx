import Link from 'next/link';
import { FEATURE_GROUP_LABELS, FEATURES, PLAN_LABELS, type FeatureGroup } from '@diabrain/core';
import { FeatureIcon, Icon } from './icons';
import { ModuleScene } from './module-scenes';

/** La carte d'urgence a sa propre section sur l'accueil : elle ne se perd pas dans la liste. */
const GROUPS: FeatureGroup[] = ['daily', 'outings', 'documents', 'family'];

/** Quatre familles : le texte reste en place pendant que l'extrait d'écran défile à côté. */
export function ModuleIndex() {
  return (
    <div className="families">
      {GROUPS.map((group) => (
        <section key={group} className="family" aria-labelledby={`groupe-${group}`}>
          <div className="family__text">
            <h2 id={`groupe-${group}`} className="title">
              {FEATURE_GROUP_LABELS[group]}.
            </h2>
            <ul className="module-list">
              {FEATURES.filter((f) => f.group === group).map((feature) => (
                <li key={feature.id}>
                  <Link href={feature.path} className="module-row">
                    <FeatureIcon id={feature.id} />
                    <span className="module-row__name">{feature.name}</span>
                    <span className="module-row__plan">
                      {feature.minPlan === 'plus' ? PLAN_LABELS.plus : 'Gratuit'}
                    </span>
                    <Icon name="arrow" className="icon--link" />
                    <span className="module-row__summary">{feature.summary}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <ModuleScene group={group} />
        </section>
      ))}
    </div>
  );
}
