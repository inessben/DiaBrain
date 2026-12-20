import type { Metadata } from 'next';
import { ModuleScreen } from '@/components/app/screens';
import { hasScreen } from '@/lib/routes';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  FEATURE_GROUP_LABELS,
  FEATURES,
  PLAN_LABELS,
  findFeatureByPath,
  getFeature,
} from '@diabrain/core';

type Props = { params: Promise<{ slug: string[] }> };

const findFeature = (slug: string[]) => findFeatureByPath(`/${slug.join('/')}`);

export function generateStaticParams() {
  return FEATURES.map((f) => ({ slug: f.path.slice(1).split('/') }));
}

export const dynamicParams = false;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const feature = findFeature((await params).slug);
  return { title: feature?.name ?? 'Page introuvable', description: feature?.summary };
}

/**
 * Page de module : présentation pour un visiteur, écran de travail une fois connecté. Les deux
 * sont dans la même page statique, que le service worker peut servir sans réseau.
 */
export default async function FeaturePage({ params }: Props) {
  const feature = findFeature((await params).slug);
  if (!feature) notFound();

  const plus = feature.minPlan === 'plus';
  const urgent = feature.group === 'emergency';

  const screen = hasScreen(feature.id) ? feature.id : null;
  const wrapper = screen ? `presentation${urgent ? ' presentation--urgent' : ''}` : undefined;

  return (
    <>
      {screen && <ModuleScreen id={screen} />}
      <div className={wrapper}>
        <section className={`page-banner${urgent ? ' page-banner--urgent' : ''}`}>
          <div className="container">
            <nav aria-label="Fil d'Ariane" className="breadcrumb">
              <ol>
                <li>
                  <Link href="/">Accueil</Link>
                </li>
                {!urgent && (
                  <li>
                    <Link href="/#modules">{FEATURE_GROUP_LABELS[feature.group]}</Link>
                  </li>
                )}
                <li aria-current="page">{feature.name}</li>
              </ol>
            </nav>
            <h1 className="display display--page">
              {feature.name}
              <span className="dot">.</span>
            </h1>
            <p className="lead">{feature.summary}</p>
            <p className={`plan-tag${plus ? ' plan-tag--plus' : ''}`}>
              {plus ? `Inclus dans ${PLAN_LABELS.plus}` : "Inclus dans l'offre gratuite"}
            </p>
          </div>
        </section>

        <div className="container page-body">
          <section className="panel panel--split" aria-labelledby="titre-fonctions">
            <div>
              <h2 id="titre-fonctions" className="panel__title">
                Ce que fait ce module<span className="dot">.</span>
              </h2>
              <ul className="tick-list">
                {feature.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </div>
            <div className="status">
              {screen ? (
                <>
                  <p className="status__label">Avec votre compte</p>
                  <p>
                    Ce module fonctionne sur ordinateur et sur téléphone, avec les mêmes données.
                    Vos saisies sont gardées sur l&apos;appareil quand le réseau manque.
                  </p>
                  <div className="row__actions">
                    <Link href="/inscription" className="button button--primary">
                      Créer un compte
                    </Link>
                    <Link href="/connexion" className="button button--quiet">
                      Se connecter
                    </Link>
                  </div>
                </>
              ) : (
                <>
                  <p className="status__label">Écran en construction</p>
                  <p>
                    Le fonctionnement de ce module est prêt côté serveur. Son écran sera affiché sur
                    cette page dès qu&apos;il sera terminé.
                  </p>
                </>
              )}
              {plus && (
                <p>
                  <Link href="/#offres" className="text-link">
                    Ce que comprend {PLAN_LABELS.plus}
                  </Link>
                </p>
              )}
            </div>
          </section>

          {feature.related.length > 0 && (
            <section className="panel" aria-labelledby="titre-relies">
              <h2 id="titre-relies" className="panel__title">
                Relié à<span className="dot">.</span>
              </h2>
              <p className="muted">Ces modules échangent des données avec {feature.name}.</p>
              <ul className="chips chips--links">
                {feature.related.map((id) => {
                  const r = getFeature(id);
                  return (
                    <li key={id}>
                      <Link href={r.path} className="chip">
                        {r.name}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
