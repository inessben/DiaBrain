import Link from 'next/link';
import { getFeature, PLAN_LABELS, PLAN_SUMMARIES, planComparison } from '@diabrain/core';
import { JourneyPanels } from '@/components/journey-panels';
import { ModuleIndex } from '@/components/module-index';
import { JOURNEYS } from '@/content/journeys';

function formatLimit(value: number | null, key: string) {
  if (value === null) return 'Sans limite';
  if (value === 0) return 'Non inclus';
  return key === 'vaultStorageMb' ? `${value.toLocaleString('fr-FR')} Mo` : String(value);
}

export default function HomePage() {
  const { quotas } = planComparison();
  const emergency = getFeature('emergency-card');

  return (
    <>
      <section className="hero container">
        <p className="kicker">
          Pour les personnes vivant avec un diabète de type 1, et leurs proches
        </p>
        <h1 className="display">
          Moins de choses à garder en tête<span className="dot">.</span>
        </h1>
        <div className="hero__aside">
          <p className="lead">
            DiaBrain s&apos;occupe de l&apos;organisation que le diabète de type 1 impose : le sac à
            vérifier avant de sortir, le stock qui baisse, l&apos;ordonnance à renouveler, la carte
            à montrer aux secours.
          </p>
          <div className="actions">
            <Link href="/inscription" className="button button--primary">
              Créer un compte
            </Link>
            <Link href="#modules" className="button button--quiet">
              Voir les modules
            </Link>
          </div>
        </div>
      </section>

      <section className="statement container" aria-label="Ce que DiaBrain règle">
        <p>
          Un sac vérifié<span className="dot">.</span> Un stock à jour
          <span className="dot">.</span> Une ordonnance rangée<span className="dot">.</span> Une
          carte prête pour les secours<span className="dot">.</span>
        </p>
      </section>

      <section id="modules" className="section container" aria-labelledby="titre-modules">
        <header className="intro-row">
          <h2 id="titre-modules" className="title">
            Les modules<span className="dot">.</span>
          </h2>
          <p className="intro-row__text">
            Ils partagent les mêmes données : ce que vous rangez à un endroit sert ailleurs. Une
            ordonnance remplit le stock, le stock complète les sacs, les sacs préparent le voyage.
          </p>
        </header>
        <ModuleIndex />
      </section>

      <section id="parcours" className="section section--tint" aria-labelledby="titre-parcours">
        <div className="container">
          <header className="intro-row">
            <h2 id="titre-parcours" className="title">
              Comment ils s&apos;enchaînent<span className="dot">.</span>
            </h2>
            <p className="intro-row__text">
              Quatre situations du quotidien, et ce que DiaBrain fait à chaque étape. Ouvrez un
              parcours pour voir les modules qu&apos;il traverse.
            </p>
          </header>
          <JourneyPanels journeys={JOURNEYS} />
        </div>
      </section>

      <section className="section container" aria-labelledby="titre-urgence">
        <div className="urgent-panel">
          <div>
            <p className="kicker kicker--on-dark">Gratuite, jamais limitée par l&apos;offre</p>
            <h2 id="titre-urgence" className="title">
              Si quelqu&apos;un doit agir à votre place<span className="dot">.</span>
            </h2>
          </div>
          <div>
            <ul className="tick-list">
              {emergency.details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
            <Link href={emergency.path} className="button button--urgent button--large">
              Ouvrir la carte d&apos;urgence
            </Link>
          </div>
        </div>
      </section>

      <section id="offres" className="section container" aria-labelledby="titre-offres">
        <div className="split">
          <div>
            <h2 id="titre-offres" className="title">
              Ce que couvre chaque offre<span className="dot">.</span>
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

      <section id="principes" className="section section--tint" aria-labelledby="titre-principes">
        <div className="container split">
          <h2 id="titre-principes" className="title">
            Ce que DiaBrain ne fait pas<span className="dot">.</span>
          </h2>
          <ol className="numbered-list">
            <li>
              <strong>Aucune décision médicale.</strong> Pas de diagnostic, pas de calcul de dose,
              pas de choix de traitement. Votre équipe soignante reste votre référence.
            </li>
            <li>
              <strong>Aucune glycémie interprétée.</strong> DiaBrain gère des objets, des quantités,
              des dates et des documents.
            </li>
            <li>
              <strong>Aucun partage par défaut.</strong> Un proche ne voit que les modules que vous
              lui ouvrez, et vous pouvez retirer l&apos;accès à tout moment.
            </li>
            <li>
              <strong>Aucune donnée gardée contre votre gré.</strong> Vous pouvez exporter vos
              données ou demander leur effacement.
            </li>
          </ol>
        </div>
      </section>
    </>
  );
}
