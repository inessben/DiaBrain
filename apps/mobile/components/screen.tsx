import { plural, syncMessage, type State } from '@diabrain/client';
import {
  CONSENTS,
  MEDICAL_DISCLAIMER,
  PLAN_LABELS,
  PLAN_SUMMARIES,
  getFeature,
  type FeatureId,
} from '@diabrain/core';
import { useEffect, useState, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { client, useDiaBrain } from '../lib/diabrain';
import {
  ActionButton,
  Button,
  Choice,
  Form,
  LinkButton,
  Loading,
  Notice,
  Panel,
  Title,
  useStyles,
} from './ui';

export interface ScreenProps {
  state: State;
  profileId: string;
  writable: boolean;
}

/** Page défilante : clavier évité, tirer vers le bas pour synchroniser. */
export function Page({ title, children }: { title?: string; children: ReactNode }) {
  const { s, colors } = useStyles();
  const { syncing, status } = useDiaBrain();
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.paper }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={90}
    >
      <ScrollView
        contentContainerStyle={{
          padding: 20,
          paddingBottom: 48,
          gap: 20,
          width: '100%',
          maxWidth: 760,
          alignSelf: 'center',
        }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          status === 'ready' ? (
            <RefreshControl
              refreshing={syncing}
              onRefresh={() => void client.sync()}
              tintColor={colors.blue}
              colors={[colors.blue]}
            />
          ) : undefined
        }
      >
        {title && <Title>{title}</Title>}
        {children}
        <Text style={[s.soft, { marginTop: 12 }]}>{MEDICAL_DISCLAIMER}</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

// Profil affiché, commun à tous les écrans tant que l'application est ouverte.
let chosenProfile = '';
const choiceListeners = new Set<(id: string) => void>();
function useProfileChoice() {
  const [choice, setChoice] = useState(chosenProfile);
  useEffect(() => {
    choiceListeners.add(setChoice);
    setChoice(chosenProfile);
    return () => void choiceListeners.delete(setChoice);
  }, []);
  return [
    choice,
    (id: string) => {
      chosenProfile = id;
      choiceListeners.forEach((l) => l(id));
    },
  ] as const;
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
  const scopes = state.scope.filter((x) => x.readable.includes(feature));
  const current = scopes.find((x) => x.profileId === choice) ?? scopes[0];
  const owner = state.scope.some((x) => x.role === 'owner');
  return (
    <Page title={title}>
      {scopes.length > 1 && (
        <Choice
          label="Profil affiché"
          options={scopes.map((x) => [x.profileId, x.firstName] as const)}
          value={current?.profileId ?? ''}
          onChange={choose}
        />
      )}
      <SyncStatus state={state} />
      {state.consentRequired ? (
        <ConsentPanel />
      ) : current ? (
        <>
          {!current.writable.includes(feature) &&
            feature !== 'my-brain' &&
            state.status === 'ready' && (
              <AccessNotice feature={feature} owner={current.role === 'owner'} shared />
            )}
          {children({
            state,
            profileId: current.profileId,
            writable: state.status === 'ready' && current.writable.includes(feature),
          })}
        </>
      ) : state.scope.length > 0 ? (
        <AccessNotice feature={feature} owner={owner} />
      ) : state.syncedAt ? (
        <FirstProfile />
      ) : state.problem ? (
        <Notice>
          Vos données ne sont pas encore sur ce téléphone. Elles arriveront dès que la connexion
          sera rétablie.
        </Notice>
      ) : (
        <Loading />
      )}
    </Page>
  );
}

/** Où en sont les données, et les écritures refusées s'il y en a. */
export function SyncStatus({ state }: { state: State }) {
  const { s } = useStyles();
  const { failed } = state;
  const alert = state.problem !== null || state.status === 'expired';
  return (
    <>
      <Text
        style={alert ? [s.text, { fontWeight: '700' }] : s.soft}
        accessibilityLiveRegion="polite"
      >
        {syncMessage(state)}
      </Text>
      {state.status === 'expired' && (
        <>
          <LinkButton label="Se reconnecter" href="/connexion" kind="primary" />
          <LinkButton label="Supprimer la copie de ce téléphone" href="/reglages" />
        </>
      )}
      {failed.length > 0 && (
        <Panel
          title={plural(
            failed.length,
            'modification non enregistrée',
            'modifications non enregistrées',
          )}
        >
          {failed.map((f) => (
            <View key={f.id} style={{ gap: 8 }}>
              <Text style={s.label}>{f.label}</Text>
              <Text style={s.text}>{f.message}</Text>
              <View style={s.actions}>
                <Button label="Renvoyer" hint={f.label} onPress={() => void client.retry(f.id)} />
                <Button
                  label="Abandonner"
                  hint={f.label}
                  onPress={() => void client.dismiss(f.id)}
                />
              </View>
            </View>
          ))}
        </Panel>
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
  const { s } = useStyles();
  if (!owner) {
    return (
      <Notice>
        {shared ? 'Partagé avec vous en lecture seule.' : 'Ce module n’est pas partagé avec vous.'}
      </Notice>
    );
  }
  // Aucun achat proposé ici : iOS et Android l'imposent par leur propre boutique.
  return (
    <Panel title={`${getFeature(feature).name} fait partie de ${PLAN_LABELS.plus}`}>
      <Text style={s.soft}>{PLAN_SUMMARIES.plus}</Text>
      <TrialButton />
    </Panel>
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
    <ActionButton
      label={`Essayer pendant ${trial.days} jours`}
      kind="primary"
      onAction={async () => {
        await client.online('POST', '/v1/me/subscription/trial', { body: {} });
        await client.sync();
      }}
    />
  );
}

function FirstProfile() {
  const { s } = useStyles();
  return (
    <Panel title="Créez votre profil">
      <Text style={s.soft}>
        Stocks, sacs et rappels sont rangés par personne. Commencez par la vôtre.
      </Text>
      <Form
        fields={[
          {
            name: 'firstName',
            label: 'Prénom',
            required: true,
            initial: client.getState().account?.firstName,
            input: { autoComplete: 'given-name', textContentType: 'givenName' },
          },
        ]}
        submit="Créer mon profil"
        onSubmit={async (v) => {
          await client.online('POST', '/v1/profiles', { body: { firstName: v.firstName } });
          await client.sync();
        }}
      />
    </Panel>
  );
}

function ConsentPanel() {
  const { s } = useStyles();
  const { label, description } = CONSENTS['health-data'];
  return (
    <Panel title="Votre accord est nécessaire">
      <Text style={s.label}>{label}</Text>
      <Text style={s.text}>{description}</Text>
      <ActionButton
        label="Donner mon accord"
        kind="primary"
        onAction={() => client.setConsent('health-data', true)}
      />
      <LinkButton label="Exporter ou supprimer mes données" href="/reglages" />
      <LinkButton label="Politique de confidentialité" href="/confidentialite" />
    </Panel>
  );
}
