'use client';

import { CONSENTS, PLAN_LABELS, PLAN_SUMMARIES, getFeature, type FeatureId } from '@diabrain/core';
import { plural, syncMessage, type State } from '@diabrain/client';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { client, useDiaBrain } from '@/lib/diabrain';
import { ActionButton, Field, Form, text } from './ui';

const STORAGE_KEY = 'diabrain-profile';
const EVENT = 'diabrain-profile';

/** Profil affiché, commun à tous les écrans et gardé d'une visite à l'autre. */
function useProfileChoice(): [string | null, (id: string) => void] {
  const [choice, setChoice] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setChoice(localStorage.getItem(STORAGE_KEY));
    read();
    window.addEventListener(EVENT, read);
    return () => window.removeEventListener(EVENT, read);
  }, []);
  return [
    choice,
    (id) => {
      localStorage.setItem(STORAGE_KEY, id);
      window.dispatchEvent(new Event(EVENT));
    },
  ];
}

export interface ScreenProps {
  state: State;
  profileId: string;
  writable: boolean;
}

/** Cadre commun des écrans : titre, profil, état de la synchronisation, droits d'accès. */
export function Screen({
  feature,
  title,
  children,
}: {
  feature: FeatureId;
  title: string;
  children: (props: ScreenProps) => ReactNode;
}) {
  const state = useDiaBrain();
  const [choice, choose] = useProfileChoice();
  // Session expirée : seule la carte d'urgence reste lisible sur l'appareil.
  const visible =
    state.status === 'ready' || (state.status === 'expired' && feature === 'emergency-card');
  if (!visible) return null;

  const scopes = state.scope.filter((s) => s.readable.includes(feature));
  const current = scopes.find((s) => s.profileId === choice) ?? scopes[0];
  return (
    <div className="container screen">
      <header className="screen__head">
        <h1 className="title">
          {title}
          <span className="dot">.</span>
        </h1>
        {scopes.length > 1 && (
          <ul className="chips" aria-label="Profil affiché">
            {scopes.map((s) => (
              <li key={s.profileId}>
                <button
                  type="button"
                  className="chip"
                  aria-pressed={s === current}
                  onClick={() => choose(s.profileId)}
                >
                  {s.firstName}
                </button>
              </li>
            ))}
          </ul>
        )}
      </header>
      <SyncStatus state={state} />
      {state.consentRequired ? (
        <ConsentPanel />
      ) : current ? (
        <>
          {!current.writable.includes(feature) && feature !== 'my-brain' && (
            <AccessNotice feature={feature} owner={current.role === 'owner'} shared />
          )}
          {children({
            state,
            profileId: current.profileId,
            writable: current.writable.includes(feature),
          })}
        </>
      ) : state.scope.length > 0 ? (
        <AccessNotice feature={feature} owner={state.scope.some((s) => s.role === 'owner')} />
      ) : state.syncedAt ? (
        <FirstProfile />
      ) : state.problem ? (
        <p className="notice">
          Vos données ne sont pas encore sur cet appareil. Elles arriveront dès que la connexion
          sera rétablie.
        </p>
      ) : (
        <p role="status">
          <span className="loader" aria-hidden="true" />
          <span className="visually-hidden">Chargement de vos données</span>
        </p>
      )}
    </div>
  );
}

/** Une ligne qui dit où en sont les données, et les écritures refusées s'il y en a. */
export function SyncStatus({ state }: { state: State }) {
  const { failed, problem, syncing, status } = state;
  return (
    <>
      <div className="sync" data-problem={problem || status === 'expired' ? '' : undefined}>
        <p role="status">{syncMessage(state)}</p>
        {status === 'expired' ? (
          <>
            <Link href="/connexion" className="text-link">
              Se reconnecter
            </Link>
            <Link href="/reglages" className="text-link">
              Supprimer la copie de cet appareil
            </Link>
          </>
        ) : (
          <button
            type="button"
            className="link-button"
            disabled={syncing}
            onClick={() => void client.sync()}
          >
            Synchroniser
          </button>
        )}
      </div>
      {failed.length > 0 && (
        <section className="notice notice--error" aria-labelledby="titre-refus">
          <h2 id="titre-refus" className="notice__title">
            {plural(
              failed.length,
              'modification non enregistrée',
              'modifications non enregistrées',
            )}
          </h2>
          <ul className="refusals">
            {failed.map((f) => (
              <li key={f.id}>
                <p>
                  <strong>{f.label}</strong>
                  <br />
                  {f.message}
                </p>
                <div className="row__actions">
                  <button
                    type="button"
                    className="button button--quiet"
                    onClick={() => void client.retry(f.id)}
                  >
                    Renvoyer
                  </button>
                  <button
                    type="button"
                    className="button button--quiet"
                    onClick={() => void client.dismiss(f.id)}
                  >
                    Abandonner
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** Pourquoi l'écran n'est pas modifiable : offre du compte, ou droits donnés par un proche. */
function AccessNotice({
  feature,
  owner,
  shared = false,
}: {
  feature: FeatureId;
  owner: boolean;
  shared?: boolean;
}) {
  if (!owner) {
    return (
      <p className="notice">
        {shared ? 'Partagé avec vous en lecture seule.' : 'Ce module n’est pas partagé avec vous.'}
      </p>
    );
  }
  const { name } = getFeature(feature);
  return (
    <section className="panel" aria-labelledby="titre-offre">
      <h2 id="titre-offre" className="panel__title">
        {name} fait partie de {PLAN_LABELS.plus}
        <span className="dot">.</span>
      </h2>
      <p className="muted">{PLAN_SUMMARIES.plus}</p>
      <TrialButton />
    </section>
  );
}

function TrialButton() {
  const [trial, setTrial] = useState<{ days: number; available: boolean } | null>(null);
  useEffect(() => {
    client
      .online<{ trial: { days: number; available: boolean } }>('GET', '/v1/me/subscription')
      .then((r) => setTrial(r.trial))
      .catch(() => undefined);
  }, []);
  if (!trial?.available) return null;
  return (
    <div className="actions">
      <ActionButton
        kind="primary"
        onAction={async () => {
          await client.online('POST', '/v1/me/subscription/trial', { body: {} });
          await client.sync();
        }}
      >
        Essayer pendant {trial.days} jours
      </ActionButton>
    </div>
  );
}

function FirstProfile() {
  return (
    <section className="panel" aria-labelledby="titre-profil">
      <h2 id="titre-profil" className="panel__title">
        Créez votre profil<span className="dot">.</span>
      </h2>
      <p className="muted">
        Stocks, sacs et rappels sont rangés par personne. Commencez par la vôtre.
      </p>
      <Form
        submit="Créer mon profil"
        onSubmit={async (data) => {
          await client.online('POST', '/v1/profiles', {
            body: { firstName: text(data, 'firstName') },
          });
          await client.sync();
        }}
      >
        <Field
          label="Prénom"
          name="firstName"
          required
          maxLength={200}
          autoComplete="given-name"
          defaultValue={client.getState().account?.firstName ?? ''}
        />
      </Form>
    </section>
  );
}

function ConsentPanel() {
  const { label, description } = CONSENTS['health-data'];
  return (
    <section className="panel" aria-labelledby="titre-accord">
      <h2 id="titre-accord" className="panel__title">
        Votre accord est nécessaire<span className="dot">.</span>
      </h2>
      <p>
        <strong>{label}.</strong> {description}
      </p>
      <div className="actions">
        <ActionButton kind="primary" onAction={() => client.setConsent('health-data', true)}>
          Donner mon accord
        </ActionButton>
        <Link href="/reglages" className="text-link">
          Exporter ou supprimer mes données
        </Link>
        <Link href="/confidentialite" className="text-link">
          Politique de confidentialité
        </Link>
      </div>
    </section>
  );
}
