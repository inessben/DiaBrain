'use client';

import { NOTIFICATION_CATEGORY_LABELS, type NotificationCategory } from '@diabrain/core';
import {
  DELETE_EFFECT,
  EXPORT_CONTENT,
  LOCAL_COPY_NOTE,
  STORE_SUBSCRIPTION_NOTE,
  WITHDRAW_EFFECT,
  consentStatus,
  exportFileName,
  formatMoment,
  type ConsentState,
} from '@diabrain/client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { client, errorText, useDiaBrain } from '@/lib/diabrain';
import { deviceSettings } from '@/lib/platform';
import {
  disablePush,
  enablePush,
  isIos,
  isStandalone,
  pushState,
  type PushState,
} from '@/lib/push';
import { SyncStatus } from './shell';
import { ActionButton, CheckField, DeleteButton, Empty, Form, Password } from './ui';

function SignedInPage({ title, children }: { title: string; children: ReactNode }) {
  const state = useDiaBrain();
  return (
    <div className="container screen">
      <h1 className="title">
        {title}
        <span className="dot">.</span>
      </h1>
      {state.status === 'loading' ? (
        <p role="status">
          <span className="loader" aria-hidden="true" />
          <span className="visually-hidden">Chargement</span>
        </p>
      ) : state.status === 'ready' ? (
        <>
          <SyncStatus state={state} />
          {children}
        </>
      ) : (
        <>
          <p className="notice">Connectez-vous pour ouvrir cette page.</p>
          <Link href="/connexion" className="button button--primary">
            Se connecter
          </Link>
          {state.status === 'expired' && (
            <Panel id="titre-copie" title="Copie sur cet appareil">
              <p>{LOCAL_COPY_NOTE}</p>
              <div className="actions">
                <DeleteButton
                  what="la copie de cet appareil"
                  onConfirm={() => void client.logout()}
                />
              </div>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

// --- Notifications ---

const targetOf = (kind: string) =>
  kind === 'reminder'
    ? { href: '/rappels', label: 'Voir les rappels' }
    : kind.startsWith('document')
      ? { href: '/coffre-fort', label: 'Voir les documents' }
      : null;

export function NotificationsPage() {
  const { notifications, unread } = useDiaBrain();
  return (
    <SignedInPage title="Notifications">
      {unread > 0 && (
        <ActionButton
          onAction={() => client.online('POST', '/v1/notifications/read-all', { body: {} })}
        >
          Tout marquer comme lu
        </ActionButton>
      )}
      {notifications.length === 0 ? (
        <Empty title="Aucune notification.">
          Vos rappels et les nouvelles de vos partages arrivent ici.
        </Empty>
      ) : (
        <ul className="rows">
          {notifications.map((n) => {
            const target = targetOf(n.kind);
            return (
              <li key={n.id} className="row">
                <div>
                  <p className="row__name">{n.title}</p>
                  {n.body && <p>{n.body}</p>}
                  <p className="row__meta">{formatMoment(n.createdAt)}</p>
                </div>
                {!n.readAt && <span className="tag tag--info">Non lue</span>}
                {(target || !n.readAt) && (
                  <div className="row__actions">
                    {target && (
                      <Link href={target.href} className="button button--quiet">
                        {target.label}
                      </Link>
                    )}
                    {!n.readAt && (
                      <button
                        type="button"
                        className="button button--quiet"
                        onClick={() => void client.mutate({ type: 'notification.read', id: n.id })}
                      >
                        Marquer comme lue<span className="visually-hidden"> : {n.title}</span>
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </SignedInPage>
  );
}

// --- Réglages ---

/** Remplace les réglages, ouverts tout en bas : la confirmation est amenée à l'écran et annoncée. */
function DeletedNotice() {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="container screen">
      <h1 className="title" ref={heading} tabIndex={-1}>
        Compte supprimé<span className="dot">.</span>
      </h1>
      <p>
        Vos données sont effacées de DiaBrain et de cet appareil. Vos autres appareils effacent leur
        copie à leur prochaine connexion, sauf la carte d&apos;urgence : supprimez-la depuis leurs
        réglages.
      </p>
      <Link href="/" className="button button--quiet">
        Revenir à l&apos;accueil
      </Link>
    </div>
  );
}

export function SettingsPage() {
  const [deleted, setDeleted] = useState(false);
  const { status } = useDiaBrain();
  if (deleted && status === 'signed-out') return <DeletedNotice />;
  return (
    <SignedInPage title="Réglages">
      <PushPanel />
      <InstallPanel />
      <SessionsPanel />
      <AccountPanel />
      <ConsentsPanel />
      <ExportPanel />
      <DeletePanel onDeleted={() => setDeleted(true)} />
    </SignedInPage>
  );
}

function Panel({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="panel" aria-labelledby={id}>
      <h2 id={id} className="panel__title">
        {title}
      </h2>
      {children}
    </section>
  );
}

const PUSH_HELP: Record<Exclude<PushState, 'on' | 'off'>, string> = {
  unsupported:
    "Ce navigateur ne reçoit pas les notifications de DiaBrain. Vos rappels restent visibles dans l'application.",
  'install-first':
    "Sur iPhone et iPad, installez d'abord DiaBrain sur l'écran d'accueil, puis activez les notifications depuis l'application installée.",
  denied:
    'Les notifications sont bloquées pour ce site. Autorisez-les dans les réglages du navigateur, puis revenez ici.',
};

interface Category {
  id: NotificationCategory;
  muted: boolean;
}

function PushPanel() {
  const [push, setPush] = useState<PushState | null>(null);
  const [details, setDetails] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    void pushState().then(setPush);
    void deviceSettings.get('show-details').then((v) => setDetails(v === 'true'));
    client
      .online<{ categories: Category[] }>('GET', '/v1/me/notifications/preferences')
      .then((r) => setCategories(r.categories))
      .catch((err: unknown) => setError(errorText(err)));
  }, []);

  async function mute(id: NotificationCategory, muted: boolean) {
    const previous = categories;
    const next = categories.map((c) => (c.id === id ? { ...c, muted } : c));
    setCategories(next);
    setError('');
    try {
      await client.online('PUT', '/v1/me/notifications/preferences', {
        body: { muted: next.filter((c) => c.muted).map((c) => c.id) },
      });
    } catch (err) {
      setCategories(previous);
      setError(errorText(err));
    }
  }

  return (
    <Panel id="titre-push" title="Notifications">
      {push && push !== 'on' && push !== 'off' && <p>{PUSH_HELP[push]}</p>}
      {push === 'off' && (
        <ActionButton kind="primary" onAction={async () => setPush(await enablePush())}>
          Activer sur cet appareil
        </ActionButton>
      )}
      {push === 'on' && (
        <>
          <p role="status">Actives sur cet appareil.</p>
          <CheckField
            checked={details}
            onChange={(e) => {
              const value = e.currentTarget.checked;
              setDetails(value);
              void deviceSettings.set('show-details', String(value));
            }}
            label="Afficher le titre des rappels, même écran verrouillé"
          />
          <ActionButton
            onAction={async () => {
              await disablePush();
              setPush(await pushState());
            }}
          >
            Désactiver sur cet appareil
          </ActionButton>
        </>
      )}
      {categories.length > 0 && (
        <fieldset className="fieldset">
          <legend>Recevoir, sur tous mes appareils</legend>
          {categories.map((c) => (
            <CheckField
              key={c.id}
              checked={!c.muted}
              onChange={(e) => void mute(c.id, !e.currentTarget.checked)}
              label={NOTIFICATION_CATEGORY_LABELS[c.id]}
            />
          ))}
        </fieldset>
      )}
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}
    </Panel>
  );
}

type InstallEvent = Event & { prompt(): Promise<void> };
let installEvent: InstallEvent | null = null;

/** Chromium propose l'installation tôt : l'événement est gardé jusqu'à l'ouverture des réglages. */
export function keepInstallEvent(event: Event) {
  event.preventDefault();
  installEvent = event as InstallEvent;
  window.dispatchEvent(new Event('diabrain-install'));
}

function InstallPanel() {
  const [mode, setMode] = useState<'installed' | 'prompt' | 'ios' | 'manual' | null>(null);
  useEffect(() => {
    const read = () =>
      setMode(isStandalone() ? 'installed' : installEvent ? 'prompt' : isIos() ? 'ios' : 'manual');
    read();
    window.addEventListener('diabrain-install', read);
    return () => window.removeEventListener('diabrain-install', read);
  }, []);
  if (!mode) return null;
  return (
    <Panel id="titre-installation" title="Application sur cet appareil">
      {mode === 'installed' && <p>DiaBrain est installé et s&apos;ouvre sans réseau.</p>}
      {mode === 'ios' && (
        <p>
          Dans Safari, touchez Partager, puis « Sur l&apos;écran d&apos;accueil ». DiaBrain
          s&apos;ouvrira alors comme une application, même sans réseau.
        </p>
      )}
      {mode === 'manual' && (
        <p>
          Si votre navigateur le permet, son menu propose « Installer » ou « Ajouter à l&apos;écran
          d&apos;accueil ».
        </p>
      )}
      {mode === 'prompt' && (
        <ActionButton
          kind="primary"
          onAction={async () => {
            await installEvent?.prompt();
            installEvent = null;
            setMode(isStandalone() ? 'installed' : 'manual');
          }}
        >
          Installer DiaBrain
        </ActionButton>
      )}
    </Panel>
  );
}

interface SessionInfo {
  id: string;
  deviceName: string | null;
  lastActiveAt: string;
  current: boolean;
}

function SessionsPanel() {
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [error, setError] = useState('');
  const read = useCallback(
    () =>
      client
        .online<{ sessions: SessionInfo[] }>('GET', '/v1/auth/sessions')
        .then((r) => setSessions(r.sessions))
        .catch((err: unknown) => setError(errorText(err))),
    [],
  );
  useEffect(() => void read(), [read]);
  return (
    <Panel id="titre-appareils" title="Appareils connectés">
      <p className="muted">
        Un appareil déconnecté à distance efface sa copie de vos données dès que DiaBrain s&apos;y
        ouvre avec du réseau, au plus tard 15 minutes après. La carte d&apos;urgence y reste
        lisible.
      </p>
      {error ? (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      ) : !sessions ? (
        <p role="status">Lecture de la liste</p>
      ) : (
        <ul className="rows">
          {sessions.map((s) => (
            <li key={s.id} className="row">
              <div>
                <p className="row__name">{s.deviceName ?? 'Appareil sans nom'}</p>
                <p className="row__meta">
                  {s.current ? 'Cet appareil' : `Actif ${formatMoment(s.lastActiveAt)}`}
                </p>
              </div>
              {!s.current && (
                <ActionButton
                  onAction={async () => {
                    await client.online('DELETE', `/v1/auth/sessions/${s.id}`);
                    await read();
                  }}
                >
                  Déconnecter<span className="visually-hidden"> {s.deviceName}</span>
                </ActionButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function AccountPanel() {
  const { account, pending, failed } = useDiaBrain();
  const [asking, setAsking] = useState(false);
  const [sent, setSent] = useState(false);
  const unsent = pending.length + failed.length;
  const leave = async () => {
    await disablePush();
    await client.logout();
  };
  return (
    <Panel id="titre-compte" title="Compte">
      <p>{account?.email}</p>
      <p className="muted">{account?.planLabel}</p>
      {account && !account.emailVerified && (
        <div className="row__actions">
          {sent ? (
            <p role="status">E-mail de confirmation envoyé.</p>
          ) : (
            <ActionButton
              onAction={async () => {
                await client.online('POST', '/v1/auth/verify-email/request', { body: {} });
                setSent(true);
              }}
            >
              Recevoir l&apos;e-mail de confirmation
            </ActionButton>
          )}
        </div>
      )}
      <div className="actions">
        {asking ? (
          <>
            <p className="notice" role="alert">
              Modifications pas encore enregistrées sur votre compte : {unsent}. Se déconnecter les
              efface.
            </p>
            <ActionButton onAction={leave}>Effacer et se déconnecter</ActionButton>
            <button type="button" className="button button--quiet" onClick={() => setAsking(false)}>
              Rester connecté
            </button>
          </>
        ) : (
          <ActionButton onAction={async () => (unsent > 0 ? setAsking(true) : leave())}>
            Se déconnecter
          </ActionButton>
        )}
      </div>
    </Panel>
  );
}

// --- Mes données ---

function ConsentsPanel() {
  const { consentRequired } = useDiaBrain();
  const [consents, setConsents] = useState<ConsentState[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const read = useCallback(
    () =>
      client
        .online<{ consents: ConsentState[] }>('GET', '/v1/me/consents')
        .then((r) => {
          setConsents(r.consents);
          setError('');
        })
        .catch((err: unknown) => setError(errorText(err))),
    [],
  );
  // Relu aussi quand l'accord change dans un autre onglet.
  useEffect(() => void read(), [read, consentRequired]);

  const change = async (c: ConsentState, granted: boolean) => {
    await client.setConsent(c.purpose, granted);
    setAsking(false);
    await read();
  };

  return (
    <Panel id="titre-accords" title="Mes accords">
      {error ? (
        <>
          <p className="notice notice--error" role="alert">
            {error}
          </p>
          <div className="actions">
            <ActionButton onAction={read}>Réessayer</ActionButton>
          </div>
        </>
      ) : !consents ? (
        <p role="status">
          <span className="loader" aria-hidden="true" />
          <span className="visually-hidden">Chargement de vos accords</span>
        </p>
      ) : (
        <ul className="rows">
          {consents.map((c) => {
            const active = c.granted && c.upToDate;
            const confirming = asking && c.required && active;
            return (
              <li key={c.purpose} className="row">
                <div>
                  <p className="row__name">{c.label}</p>
                  <p>{c.description}</p>
                  <p className="row__meta">{consentStatus(c)}</p>
                  {confirming && (
                    <p className="notice" role="alert">
                      {WITHDRAW_EFFECT}
                    </p>
                  )}
                </div>
                <div className="row__actions">
                  {confirming ? (
                    <>
                      <ActionButton onAction={() => change(c, false)}>
                        Retirer et mettre en pause
                      </ActionButton>
                      <button
                        type="button"
                        className="button button--quiet"
                        onClick={() => setAsking(false)}
                      >
                        Garder mon accord
                      </button>
                    </>
                  ) : active && c.required ? (
                    <button
                      type="button"
                      className="button button--quiet"
                      onClick={() => setAsking(true)}
                    >
                      Retirer mon accord<span className="visually-hidden"> : {c.label}</span>
                    </button>
                  ) : (
                    <ActionButton onAction={() => change(c, !active)}>
                      {active ? 'Retirer mon accord' : 'Donner mon accord'}
                      <span className="visually-hidden"> : {c.label}</span>
                    </ActionButton>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

async function downloadExport() {
  const data = await client.online<unknown>('GET', '/v1/me/export');
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = exportFileName(new Date());
  link.click();
  // Le navigateur lit le fichier après le clic : l'adresse reste valable une minute.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function ExportPanel() {
  const [done, setDone] = useState(false);
  return (
    <Panel id="titre-export" title="Exporter mes données">
      <p>{EXPORT_CONTENT}</p>
      <div className="actions">
        <ActionButton
          onAction={async () => {
            setDone(false);
            await downloadExport();
            setDone(true);
          }}
        >
          Télécharger mes données
        </ActionButton>
      </div>
      {done && <p role="status">Export prêt : il est dans vos téléchargements.</p>}
    </Panel>
  );
}

function DeletePanel({ onDeleted }: { onDeleted: () => void }) {
  const { account } = useDiaBrain();
  const [asking, setAsking] = useState(false);
  return (
    <Panel id="titre-suppression" title="Supprimer mon compte">
      <p>{DELETE_EFFECT}</p>
      {account?.plan === 'plus' && <p>{STORE_SUBSCRIPTION_NOTE}</p>}
      {asking ? (
        <Form
          submit="Supprimer définitivement"
          kind="urgent"
          onCancel={() => setAsking(false)}
          onSubmit={async (d) => {
            await client.deleteAccount(String(d.get('password')));
            onDeleted();
            await disablePush().catch(() => undefined);
          }}
        >
          <Password />
        </Form>
      ) : (
        <div className="actions">
          <button type="button" className="button button--quiet" onClick={() => setAsking(true)}>
            Supprimer mon compte
          </button>
        </div>
      )}
    </Panel>
  );
}
