import { PLAN_LABELS, findFeatureByPath, getFeature } from '@diabrain/core';
import { hasScreen } from '@diabrain/client';
import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';
import { ModuleScreen } from '../components/screens';
import { LinkButton, LinkRow, Panel, Title, useStyles } from '../components/ui';
import { useDiaBrain } from '../lib/diabrain';

/** Module : écran de travail une fois connecté, présentation sinon. */
export default function FeatureScreen() {
  const { slug } = useLocalSearchParams<{ slug: string[] }>();
  const feature = findFeatureByPath(`/${([] as string[]).concat(slug ?? []).join('/')}`);
  const { s, colors } = useStyles();
  const { status } = useDiaBrain();
  const screen = { backgroundColor: colors.paper };
  const content = { padding: 24, gap: 32, paddingBottom: 64 };

  if (!feature) {
    return (
      <View style={[screen, content, { flex: 1 }]}>
        <Stack.Screen options={{ title: '' }} />
        <Title>Cette page est introuvable</Title>
        <Text style={s.soft}>
          Le lien est peut-être ancien. Vos données ne sont pas concernées.
        </Text>
        <LinkButton label="Revenir à l'accueil" href="/" kind="primary" />
      </View>
    );
  }

  // Session expirée : la carte d'urgence reste lisible sur ce téléphone.
  const signedIn = status === 'ready' || (status === 'expired' && feature.id === 'emergency-card');
  const module = hasScreen(feature.id) ? feature.id : null;
  if (module && signedIn) {
    return (
      <>
        <Stack.Screen options={{ title: '' }} />
        <ModuleScreen id={module} />
      </>
    );
  }

  const urgent = feature.group === 'emergency';
  const plus = feature.minPlan === 'plus';

  return (
    <ScrollView style={screen} contentContainerStyle={content}>
      <Stack.Screen options={{ title: '' }} />

      <View style={[{ gap: 16 }, urgent && s.night]}>
        <Title onNight={urgent}>{feature.name}</Title>
        <Text style={urgent ? s.onNightSoft : s.soft}>{feature.summary}</Text>
        <Text style={urgent ? s.onNightSoft : s.soft}>
          {plus ? `Inclus dans ${PLAN_LABELS.plus}` : "Inclus dans l'offre gratuite"}
        </Text>
      </View>

      <Panel title="Ce que fait ce module">
        {feature.details.map((d) => (
          <View key={d} style={{ flexDirection: 'row', gap: 14 }}>
            <View style={[bullet, { backgroundColor: colors.ink }]} />
            <Text style={[s.text, s.flex]}>{d}</Text>
          </View>
        ))}
        <Text style={s.soft}>
          {module
            ? 'Ce module fonctionne sur ordinateur et sur téléphone, avec les mêmes données. Vos saisies sont gardées sur le téléphone quand le réseau manque.'
            : "Ce module n'est pas encore utilisable. Son écran s'ouvrira ici dès qu'il sera terminé."}
        </Text>
        {module && status === 'signed-out' && (
          <>
            <LinkButton label="Créer un compte" href="/inscription" kind="primary" />
            <LinkButton label="Se connecter" href="/connexion" />
          </>
        )}
      </Panel>

      {feature.related.length > 0 && (
        <Panel title="Relié à">
          <View>
            {feature.related.map((id) => {
              const r = getFeature(id);
              return <LinkRow key={id} feature={id} label={r.name} href={r.path as Href} />;
            })}
          </View>
        </Panel>
      )}
    </ScrollView>
  );
}

const bullet = { width: 6, height: 6, borderRadius: 3, marginTop: 10 };
