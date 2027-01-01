import {
  DELETE_EFFECT,
  EXPORT_CONTENT,
  LOCAL_COPY_NOTE,
  STORE_SUBSCRIPTION_NOTE,
  WITHDRAW_EFFECT,
  consentStatus,
  formatMoment,
  type ConsentState,
} from '@diabrain/client';
import {
  CONSENTS,
  MIN_AGE_HINT,
  MIN_AGE_LABEL,
  NOTIFICATION_CATEGORY_LABELS,
  type NotificationCategory,
} from '@diabrain/core';
import { Redirect, router } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Alert, Linking, Text, View } from 'react-native';
import { client, errorText, useDiaBrain } from '../lib/diabrain';
import { removeExport, shareExport } from '../lib/export';
import {
  deviceName,
  disableNotifications,
  enableNotifications,
  notificationState,
  pushConfigured,
  refreshNotifications,
  type NotificationState,
} from '../lib/notifications';
import { deviceSettings } from '../lib/platform';
import { LegalLinks } from './legal';
import { Page, SyncStatus } from './screen';
import {
  ActionButton,
  Button,
  Empty,
  Form,
  LinkButton,
  Loading,
  Notice,
  Panel,
  Tag,
  Toggle,
  confirmDelete,
  useStyles,
  type FieldSpec,
} from './ui';

// --- Connexion et inscription ---

const EMAIL: FieldSpec = {
  name: 'email',
  label: 'Adresse e-mail',
  required: true,
  input: {
    keyboardType: 'email-address',
    autoCapitalize: 'none',
    autoCorrect: false,
    autoComplete: 'email',
    textContentType: 'username',
    maxLength: 254,
  },
};

const password = (fresh: boolean): FieldSpec => ({
  name: 'password',
  label: fresh ? 'Nouveau mot de passe' : 'Mot de passe',
  required: true,
  hint: fresh ? '12 caractères au minimum. Une phrase convient très bien.' : undefined,
  input: {
    secureTextEntry: true,
    autoCapitalize: 'none',
    autoComplete: fresh ? 'new-password' : 'current-password',
    textContentType: fresh ? 'newPassword' : 'password',
    maxLength: 128,
  },
});

export function LoginScreen() {
  const { status, pending } = useDiaBrain();
  if (status === 'ready') return <Redirect href="/" />;
  return (
    <Page title="Se connecter">
      {status === 'expired' && (
        <Notice>
          Votre session a expiré.
          {pending.length > 0 &&
            ` Des modifications attendent sur ce téléphone (${pending.length}) : reconnectez-vous avec le même compte pour les envoyer. Avec un autre compte, elles sont effacées.`}
        </Notice>
      )}
      <Form
        fields={[EMAIL, password(false)]}
        submit="Se connecter"
        onSubmit={(v) =>
          client.login({ email: v.email!, password: v.password!, deviceName: deviceName() })
        }
      />
      <LinkButton label="Mot de passe oublié" href="/mot-de-passe-oublie" kind="link" />
      <LinkButton label="Créer un compte" href="/inscription" />
    </Page>
  );
}

export function RegisterScreen() {
  const { s } = useStyles();
  const { status } = useDiaBrain();
  if (status === 'ready') return <Redirect href="/" />;
  const { label, description } = CONSENTS['health-data'];
  return (
    <Page title="Créer un compte">
      <Text style={s.text}>
        {label} : {description}
      </Text>
      <Text style={s.text}>
        En créant un compte, vous acceptez les conditions d&apos;utilisation. La politique de
        confidentialité explique l&apos;usage de vos données.
      </Text>
      <LegalLinks only={['terms', 'privacy']} />
      <Form
        fields={[
          {
            name: 'firstName',
            label: 'Prénom (facultatif)',
            input: { autoComplete: 'given-name', textContentType: 'givenName', maxLength: 100 },
          },
          EMAIL,
          password(true),
          {
            name: 'age',
            label: `${MIN_AGE_LABEL} ${MIN_AGE_HINT}`,
            type: 'switch',
            initial: 'false',
          },
          {
            name: 'terms',
            label: "J'accepte l'enregistrement de mes données de santé (obligatoire)",
            type: 'switch',
            initial: 'false',
          },
          {
            name: 'news',
            label: 'Recevoir les nouveautés de DiaBrain par e-mail (facultatif)',
            type: 'switch',
            initial: 'false',
          },
        ]}
        submit="Créer mon compte"
        onSubmit={async (v) => {
          if (v.age !== 'true') throw new Error(MIN_AGE_HINT);
          if (v.terms !== 'true')
            throw new Error('Votre accord sur les données de santé est nécessaire.');
          if (v.password!.length < 12)
            throw new Error('Le mot de passe doit contenir au moins 12 caractères.');
          await client.register({
            email: v.email!,
            password: v.password!,
            firstName: v.firstName || undefined,
            acceptTerms: true,
            oldEnough: true,
            productNews: v.news === 'true',
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            locale: 'fr',
            deviceName: deviceName(),
          });
        }}
      />
    </Page>
  );
}

export function ForgotScreen() {
  const [sent, setSent] = useState(false);
  return (
    <Page title="Mot de passe oublié">
      {sent ? (
        <Notice>
          Si un compte existe avec cette adresse, un lien vient de partir. Il n&apos;est valable que
          peu de temps : ouvrez-le dès maintenant.
        </Notice>
      ) : (
        <Form
          fields={[EMAIL]}
          submit="Recevoir le lien"
          onSubmit={async (v) => {
            await client.api.request('POST', '/v1/auth/password/forgot', {
              body: { email: v.email },
              auth: false,
            });
            setSent(true);
          }}
        />
      )}
    </Page>
  );
}

function SignedIn({ title, children }: { title: string; children: ReactNode }) {
  const { s } = useStyles();
  const state = useDiaBrain();
  return (
    <Page title={title}>
      {state.status === 'loading' ? (
        <Loading />
      ) : state.status === 'ready' ? (
        <>
          <SyncStatus state={state} />
          {children}
        </>
      ) : (
        <>
          <Notice>Connectez-vous pour ouvrir cette page.</Notice>
          <LinkButton label="Se connecter" href="/connexion" kind="primary" />
          {state.status === 'expired' && (
            <Panel title="Copie sur ce téléphone">
              <Text style={s.text}>{LOCAL_COPY_NOTE}</Text>
              <Button
                label="Supprimer"
                hint="la copie de ce téléphone"
                onPress={() =>
                  confirmDelete('la copie de ce téléphone', () => void client.logout())
                }
              />
            </Panel>
          )}
        </>
      )}
    </Page>
  );
}

// --- Notifications reçues ---

const targetOf = (kind: string) =>
  kind === 'reminder'
    ? ({ href: '/rappels', label: 'Voir les rappels' } as const)
    : kind.startsWith('document')
      ? ({ href: '/coffre-fort', label: 'Voir les documents' } as const)
      : null;

export function NotificationsScreen() {
  const { s } = useStyles();
  const { notifications, unread } = useDiaBrain();
  return (
    <SignedIn title="Notifications">
      {unread > 0 && (
        <ActionButton
          label="Tout marquer comme lu"
          onAction={() => client.online('POST', '/v1/notifications/read-all', { body: {} })}
        />
      )}
      {notifications.length === 0 ? (
        <Empty title="Aucune notification.">
          Vos rappels et les nouvelles de vos partages arrivent ici.
        </Empty>
      ) : (
        <View style={s.rows}>
          {notifications.map((n) => {
            const target = targetOf(n.kind);
            return (
              <View key={n.id} style={s.row}>
                <View style={s.rowHead}>
                  <Text style={[s.rowName, s.flex]}>{n.title}</Text>
                  {!n.readAt && <Tag kind="ok">Non lue</Tag>}
                </View>
                {n.body && <Text style={s.text}>{n.body}</Text>}
                <Text style={s.soft}>{formatMoment(n.createdAt)}</Text>
                <View style={s.actions}>
                  {target && <LinkButton label={target.label} href={target.href} />}
                  {!n.readAt && (
                    <Button
                      label="Marquer comme lue"
                      hint={n.title}
                      onPress={() => void client.mutate({ type: 'notification.read', id: n.id })}
                    />
                  )}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </SignedIn>
  );
}

// --- Réglages ---

export function SettingsScreen() {
  return (
    <SignedIn title="Réglages">
      <NotificationPanel />
      <SessionsPanel />
      <AccountPanel />
      <ConsentsPanel />
      <ExportPanel />
      <DeletePanel />
      <Panel title="Informations légales">
        <LegalLinks />
      </Panel>
    </SignedIn>
  );
}

interface Category {
  id: NotificationCategory;
  muted: boolean;
}

function NotificationPanel() {
  const { s } = useStyles();
  const [state, setState] = useState<NotificationState | null>(null);
  const [details, setDetails] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    void notificationState().then(setState);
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
      await refreshNotifications();
    } catch (err) {
      setCategories(previous);
      setError(errorText(err));
    }
  }

  return (
    <Panel title="Notifications">
      {state === 'denied' && (
        <>
          <Text style={s.text}>
            Les notifications de DiaBrain sont bloquées dans les réglages du téléphone.
          </Text>
          <Button
            label="Ouvrir les réglages du téléphone"
            onPress={() => void Linking.openSettings()}
          />
        </>
      )}
      {state === 'off' && (
        <ActionButton
          label="Activer sur ce téléphone"
          kind="primary"
          onAction={async () => setState(await enableNotifications())}
        />
      )}
      {state === 'on' && (
        <>
          <Text style={s.text}>
            Actives. Les rappels des 14 prochains jours sont programmés sur ce téléphone et sonnent
            sans réseau.
          </Text>
          {!pushConfigured() && (
            <Text style={s.soft}>
              Les autres nouvelles (documents, partages) s&apos;affichent à l&apos;ouverture de
              DiaBrain : cette version ne reçoit pas de notifications à distance.
            </Text>
          )}
          <Toggle
            label="Afficher le titre des rappels, même écran verrouillé"
            value={details}
            onChange={(value) => {
              setDetails(value);
              void deviceSettings.set('show-details', String(value)).then(refreshNotifications);
            }}
          />
          <ActionButton
            label="Désactiver sur ce téléphone"
            onAction={async () => {
              await disableNotifications();
              setState(await notificationState());
            }}
          />
        </>
      )}
      {categories.length > 0 && <Text style={s.label}>Recevoir, sur tous mes appareils</Text>}
      {categories.map((c) => (
        <Toggle
          key={c.id}
          label={NOTIFICATION_CATEGORY_LABELS[c.id]}
          value={!c.muted}
          onChange={(on) => void mute(c.id, !on)}
        />
      ))}
      {!!error && <Notice error>{error}</Notice>}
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
  const { s } = useStyles();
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
    <Panel title="Appareils connectés">
      <Text style={s.soft}>
        Un appareil déconnecté à distance efface sa copie de vos données dès que DiaBrain s&apos;y
        ouvre avec du réseau, au plus tard 15 minutes après. La carte d&apos;urgence y reste
        lisible.
      </Text>
      {error ? (
        <Notice error>{error}</Notice>
      ) : !sessions ? (
        <Loading />
      ) : (
        sessions.map((x) => (
          <View key={x.id} style={{ gap: 8 }}>
            <Text style={s.label}>{x.deviceName ?? 'Appareil sans nom'}</Text>
            <Text style={s.soft}>
              {x.current ? 'Cet appareil' : `Actif ${formatMoment(x.lastActiveAt)}`}
            </Text>
            {!x.current && (
              <ActionButton
                label="Déconnecter"
                hint={x.deviceName ?? undefined}
                onAction={async () => {
                  await client.online('DELETE', `/v1/auth/sessions/${x.id}`);
                  await read();
                }}
              />
            )}
          </View>
        ))
      )}
    </Panel>
  );
}

function AccountPanel() {
  const { s } = useStyles();
  const { account, pending, failed } = useDiaBrain();
  const [sent, setSent] = useState(false);
  const unsent = pending.length + failed.length;

  async function leave() {
    // L'inscription push est retirée tant que la session existe ; le réglage reste au téléphone.
    const wasOn = (await deviceSettings.get('notifications')) === 'on';
    await disableNotifications();
    if (wasOn) await deviceSettings.set('notifications', 'on');
    await client.logout();
    router.dismissTo('/');
  }

  return (
    <Panel title="Compte">
      <Text style={s.text}>{account?.email}</Text>
      <Text style={s.soft}>{account?.planLabel}</Text>
      {account && !account.emailVerified && !sent && (
        <ActionButton
          label="Recevoir l'e-mail de confirmation"
          onAction={async () => {
            await client.online('POST', '/v1/auth/verify-email/request', { body: {} });
            setSent(true);
          }}
        />
      )}
      {sent && <Text style={s.text}>E-mail de confirmation envoyé.</Text>}
      <ActionButton
        label="Se déconnecter"
        onAction={async () => {
          if (unsent === 0) return leave();
          Alert.alert(
            'Modifications non envoyées',
            `Modifications pas encore enregistrées sur votre compte : ${unsent}. Se déconnecter les efface.`,
            [
              { text: 'Rester connecté', style: 'cancel' },
              {
                text: 'Effacer et se déconnecter',
                style: 'destructive',
                onPress: () => void leave(),
              },
            ],
          );
        }}
      />
    </Panel>
  );
}

// --- Mes données ---

function ConsentsPanel() {
  const { s } = useStyles();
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
  useEffect(() => void read(), [read, consentRequired]);

  const change = async (c: ConsentState, granted: boolean) => {
    await client.setConsent(c.purpose, granted);
    setAsking(false);
    await read();
  };

  return (
    <Panel title="Mes accords">
      {error ? (
        <>
          <Notice error>{error}</Notice>
          <ActionButton label="Réessayer" onAction={read} />
        </>
      ) : !consents ? (
        <Loading />
      ) : (
        consents.map((c) => {
          const active = c.granted && c.upToDate;
          return (
            <View key={c.purpose} style={{ gap: 8 }}>
              <Text style={s.label}>{c.label}</Text>
              <Text style={s.text}>{c.description}</Text>
              <Text style={s.soft}>{consentStatus(c)}</Text>
              {asking && c.required && active ? (
                <>
                  <Notice>{WITHDRAW_EFFECT}</Notice>
                  <ActionButton
                    label="Retirer et mettre en pause"
                    onAction={() => change(c, false)}
                  />
                  <Button label="Garder mon accord" onPress={() => setAsking(false)} />
                </>
              ) : active && c.required ? (
                <Button label="Retirer mon accord" hint={c.label} onPress={() => setAsking(true)} />
              ) : (
                <ActionButton
                  label={active ? 'Retirer mon accord' : 'Donner mon accord'}
                  hint={c.label}
                  onAction={() => change(c, !active)}
                />
              )}
            </View>
          );
        })
      )}
    </Panel>
  );
}

function ExportPanel() {
  const { s } = useStyles();
  // Fichier d'un export précédent, une fois le partage terminé.
  useEffect(removeExport, []);
  return (
    <Panel title="Exporter mes données">
      <Text style={s.text}>{EXPORT_CONTENT}</Text>
      <ActionButton label="Exporter mes données" onAction={shareExport} />
    </Panel>
  );
}

function DeletePanel() {
  const { s } = useStyles();
  const { account } = useDiaBrain();
  const [asking, setAsking] = useState(false);
  return (
    <Panel title="Supprimer mon compte">
      <Text style={s.text}>{DELETE_EFFECT}</Text>
      {account?.plan === 'plus' && <Text style={s.text}>{STORE_SUBSCRIPTION_NOTE}</Text>}
      {asking ? (
        <Form
          fields={[password(false)]}
          submit="Supprimer définitivement"
          kind="danger"
          onCancel={() => setAsking(false)}
          onSubmit={async (v) => {
            await client.deleteAccount(v.password!);
            removeExport();
            await disableNotifications().catch(() => undefined);
            router.dismissTo('/');
            Alert.alert(
              'Compte supprimé',
              "Vos données sont effacées de DiaBrain et de ce téléphone. Vos autres appareils effacent leur copie à leur prochaine connexion, sauf la carte d'urgence : supprimez-la depuis leurs réglages.",
            );
          }}
        />
      ) : (
        <Button label="Supprimer mon compte" onPress={() => setAsking(true)} />
      )}
    </Panel>
  );
}
