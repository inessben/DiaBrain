import Link from 'next/link';
import {
  FEATURES,
  getFeature,
  PLAN_LABELS,
  PLAN_SUMMARIES,
  planComparison,
  type FeatureId,
} from '@diabrain/core';
import { CtaLink } from '@/components/cta-link';
import { FeatureIcon, Icon } from '@/components/icons';
import { JourneyPanels } from '@/components/journey-panels';
import { ModuleIndex } from '@/components/module-index';
import { RegisterCard } from '@/components/register-card';
import { ScrollReveal } from '@/components/scroll-reveal';
import { JOURNEYS } from '@/content/journeys';

const PRINCIPLES = [
  [
    'Aucune décision médicale.',
    'Pas de diagnostic, pas de calcul de dose, pas de choix de traitement.',
  ],
  [
    'Aucune glycémie interprétée.',
    'DiaBrain gère des objets, des quantités, des dates et des documents.',
  ],
  [
    'Aucun partage par défaut.',
    "Un proche ne voit que les modules que vous lui ouvrez, et vous pouvez retirer l'accès à tout moment.",
  ],
  [
    'Aucune donnée gardée contre votre gré.',
    'Vous pouvez exporter vos données ou demander leur effacement.',
  ],
] as const;

function formatLimit(value: number | null, key: string) {
  if (value === null) return 'Sans limite';
  if (value === 0) return 'Non inclus';
  return key === 'vaultStorageMb' ? `${value.toLocaleString('fr-FR')} Mo` : String(value);
}

/** Sur téléphone, la photo est cadrée en hauteur : elle déborde de l'écran. */
const HERO_SIZES = '(max-width: 860px) 300vw, 100vw';

const heroSources = (format: 'avif' | 'webp') =>
  [800, 1600, 2560].map((w) => `/accueil-${w}.${format} ${w}w`).join(', ');

/** Repère visuel au fil de la phrase ; le mot juste avant dit déjà ce que c'est. */
function InlineIcon({ id }: { id: FeatureId }) {
  return (
    <span className="statement__icon">
      <FeatureIcon id={id} />
    </span>
  );
}

export default function HomePage() {
  const { quotas } = planComparison();
  const emergency = getFeature('emergency-card');

  return (
    <div className="home">
      <ScrollReveal />
      <section className="hero" aria-labelledby="titre-accueil">
        <div className="hero__inner container">
          <h1 id="titre-accueil" className="display">
            Moins de choses à garder en tête.
          </h1>
          <div className="hero__text">
            <p>
              Le sac à vérifier avant de sortir, le stock qui baisse, l&apos;ordonnance à renouveler
              : DiaBrain s&apos;occupe de l&apos;organisation que le diabète de type 1 impose, pour
              vous et vos proches.
            </p>
            <CtaLink href="/inscription">Créer un compte</CtaLink>
          </div>
        </div>
        <picture>
          <source type="image/avif" srcSet={heroSources('avif')} sizes={HERO_SIZES} />
          <source type="image/webp" srcSet={heroSources('webp')} sizes={HERO_SIZES} />
          <img
            className="hero__photo"
            src="/accueil-1600.webp"
            alt="Une famille joue sur le tapis du salon : deux parents, un bébé et deux enfants."
            width={1600}
            height={939}
            fetchPriority="high"
          />
        </picture>
      </section>

      <section className="statement-block container" aria-labelledby="titre-modules">
        <dl className="facts">
          <div>
            <dt>{FEATURES.length} modules</dt>
            <dd>reliés entre eux</dd>
          </div>
          <div>
            <dt>14 jours</dt>
            <dd>d&apos;essai de {PLAN_LABELS.plus}</dd>
          </div>
          <div>
            <dt>0 €</dt>
            <dd>pour la carte d&apos;urgence</dd>
          </div>
        </dl>
        <h2 id="titre-modules" className="title statement">
          Une ordonnance <InlineIcon id="dia-vault" /> remplit le stock. Le stock{' '}
          <InlineIcon id="stocks" /> complète les sacs. Les sacs <InlineIcon id="smart-bags" />{' '}
          préparent le voyage.
        </h2>
      </section>

      <section id="parcours" className="section" aria-labelledby="titre-parcours">
        <div className="container">
          <header className="intro-row">
            <h2 id="titre-parcours" className="title">
              Comment ils s&apos;enchaînent.
            </h2>
            <p className="intro-row__text">
              Quatre situations du quotidien, et ce que DiaBrain fait à chaque étape.
            </p>
          </header>
          <JourneyPanels journeys={JOURNEYS} />
        </div>
      </section>

      <div id="modules" className="container">
        <ModuleIndex />
      </div>

      <section className="urgent-block" aria-labelledby="titre-urgence">
        <div className="urgent-block__center">
          <h2 id="titre-urgence" className="title">
            Si quelqu&apos;un doit agir à votre place.
          </h2>
          <p>La carte d&apos;urgence est gratuite, quelle que soit l&apos;offre.</p>
          <Link href={emergency.path} className="button button--inverse">
            <Icon name="emergency" />
            Ouvrir la carte d&apos;urgence
          </Link>
        </div>
        <ul className="urgent-block__facts">
          {emergency.details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      </section>

      <section id="offres" className="section section--surface" aria-labelledby="titre-offres">
        <div className="container split">
          <div>
            <h2 id="titre-offres" className="title">
              Ce que couvre chaque offre.
            </h2>
            <p className="muted">
              Le paiement passe par l&apos;App Store, Google Play ou Stripe : DiaBrain ne voit
              jamais vos moyens de paiement. Essai de 14 jours, une fois par compte.
            </p>
          </div>
          <div>
            <ul className="plan-list">
              {(['free', 'plus'] as const).map((plan) => (
                <li key={plan} className="plan-row">
                  <h3>{PLAN_LABELS[plan]}</h3>
                  <p>{PLAN_SUMMARIES[plan]}</p>
                </li>
              ))}
            </ul>
            <div className="table-wrap">
              <table className="quota-table">
                <caption className="visually-hidden">Limites de chaque offre</caption>
                <thead>
                  <tr>
                    <th scope="col">Limite</th>
                    <th scope="col">{PLAN_LABELS.free}</th>
                    <th scope="col">{PLAN_LABELS.plus}</th>
                  </tr>
                </thead>
                <tbody>
                  {quotas.map((q) => (
                    <tr key={q.key}>
                      <th scope="row">{q.label}</th>
                      <td>{formatLimit(q.plans.free, q.key)}</td>
                      <td>{formatLimit(q.plans.plus, q.key)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="note">
              Si l&apos;abonnement s&apos;arrête, rien n&apos;est supprimé : les modules{' '}
              {PLAN_LABELS.plus} passent en lecture seule. Les rappels automatiques et la carte
              d&apos;urgence ne dépendent jamais de l&apos;offre.
            </p>
          </div>
        </div>
      </section>

      <section id="principes" className="section" aria-labelledby="titre-principes">
        <div className="container split">
          <div className="split__side">
            <h2 id="titre-principes" className="title">
              Ce que DiaBrain ne fait pas.
            </h2>
            <p className="muted">
              DiaBrain organise. Votre équipe soignante reste votre référence pour tout le reste.
            </p>
          </div>
          <div className="questions">
            {PRINCIPLES.map(([title, text]) => (
              <details key={title} open>
                <summary>
                  {title}
                  <Icon name="plus" />
                </summary>
                <p>{text}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="titre-fin">
        <div className="container split">
          <div className="split__side">
            <h2 id="titre-fin" className="title">
              Commencez par un sac.
            </h2>
            <p className="muted">
              Une liste, quelques cases à cocher, et vous partez l&apos;esprit plus libre.
            </p>
            <ol className="next-steps">
              <li>Vous créez votre compte.</li>
              <li>Vous ajoutez un profil : le vôtre, ou celui d&apos;un proche.</li>
              <li>Vous préparez un premier sac.</li>
            </ol>
          </div>
          <RegisterCard />
        </div>
      </section>
    </div>
  );
}
