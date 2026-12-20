import { PLAN_LABELS, findFeatureByPath, getFeature } from '@diabrain/core';
import { hasScreen } from '@diabrain/client';
import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { ModuleScreen } from '../components/screens';
import { LinkButton, LinkPressable } from '../components/ui';
import { useDiaBrain } from '../lib/diabrain';
import { usePalette, type Palette } from '../theme';

/** Module : écran de travail une fois connecté, présentation sinon. */
export default function FeatureScreen() {
  const { slug } = useLocalSearchParams<{ slug: string[] }>();
  const feature = findFeatureByPath(`/${([] as string[]).concat(slug ?? []).join('/')}`);
  const { colors } = usePalette();
  const s = styles(colors);
  const { status } = useDiaBrain();

  if (!feature) {
    return (
      <View style={[s.screen, s.pad]}>
        <Stack.Screen options={{ title: 'Page introuvable' }} />
        <Text style={s.title} accessibilityRole="header">
          Cette page n&apos;existe pas<Text style={s.dot}>.</Text>
        </Text>
        <LinkPressable
          href="/"

          style={({ pressed }) => [s.button, pressed && s.buttonPressed]}
        >
          <Text style={s.buttonText}>Revenir à la liste des modules</Text>
        </LinkPressable>
      </View>
    );
  }

  // Session expirée : la carte d'urgence reste lisible sur ce téléphone.
  const signedIn = status === 'ready' || (status === 'expired' && feature.id === 'emergency-card');
  const screen = hasScreen(feature.id) ? feature.id : null;
  if (screen && signedIn) {
    return (
      <>
        <Stack.Screen options={{ title: '' }} />
        <ModuleScreen id={screen} />
      </>
    );
  }

  const urgent = feature.group === 'emergency';
  const plus = feature.minPlan === 'plus';

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content}>
      <Stack.Screen options={{ title: feature.name }} />

      <View style={[s.banner, urgent && s.bannerUrgent]}>
        <Text style={[s.title, urgent && s.onNight]} accessibilityRole="header">
          {feature.name}
          <Text style={urgent ? s.dotNight : s.dot}>.</Text>
        </Text>
        <Text style={[s.lead, urgent && s.onNightSoft]}>{feature.summary}</Text>
        <Text style={[s.tag, plus && s.tagPlus, urgent && s.onNight]}>
          {plus ? `Inclus dans ${PLAN_LABELS.plus}` : "Inclus dans l'offre gratuite"}
        </Text>
      </View>

      <View style={s.panel}>
        <Text style={s.panelTitle} accessibilityRole="header">
          Ce que fait ce module<Text style={s.dot}>.</Text>
        </Text>
        {feature.details.map((d) => (
          <View key={d} style={s.tick}>
            <View style={s.tickDot} />
            <Text style={s.tickText}>{d}</Text>
          </View>
        ))}
        <View style={s.status} accessibilityRole="summary">
          <Text style={s.statusLabel}>
            {screen ? 'Avec votre compte' : 'Écran en construction'}
          </Text>
          <Text style={s.statusText}>
            {screen
              ? 'Ce module fonctionne sur ordinateur et sur téléphone, avec les mêmes données. Vos saisies sont gardées sur le téléphone quand le réseau manque.'
              : "Le fonctionnement de ce module est prêt côté serveur. Son écran sera affiché ici dès qu'il sera terminé."}
          </Text>
        </View>
        {screen && status === 'signed-out' && (
          <>
            <LinkButton label="Créer un compte" href="/inscription" kind="primary" />
            <LinkButton label="Se connecter" href="/connexion" />
          </>
        )}
      </View>

      {feature.related.length > 0 && (
        <View style={s.panel}>
          <Text style={s.panelTitle} accessibilityRole="header">
            Relié à<Text style={s.dot}>.</Text>
          </Text>
          <View style={s.chips}>
            {feature.related.map((id) => {
              const r = getFeature(id);
              return (
                <LinkPressable
                  key={id}
                  href={{ pathname: '/[...slug]', params: { slug: r.path.slice(1).split('/') } }}

                  style={({ pressed }) => [s.chip, pressed && s.chipPressed]}
                >
                  <Text style={s.chipText}>{r.name}</Text>
                </LinkPressable>
              );
            })}
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const styles = (c: Palette) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.paper },
    pad: { padding: 20, gap: 24 },
    content: { padding: 16, gap: 16, paddingBottom: 40 },
    banner: { padding: 20, borderRadius: 20, backgroundColor: c.tint, gap: 14 },
    bannerUrgent: { backgroundColor: c.night },
    title: { fontSize: 32, lineHeight: 35, fontWeight: '800', letterSpacing: -1, color: c.ink },
    dot: { color: c.accent },
    dotNight: { color: c.nightAccent },
    onNight: { color: c.onNight, borderColor: c.onNightSoft },
    onNightSoft: { color: c.onNightSoft },
    lead: { fontSize: 17, lineHeight: 24, color: c.inkSoft },
    tag: {
      alignSelf: 'flex-start',
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderWidth: 2,
      borderColor: c.line,
      borderRadius: 8,
      fontWeight: '700',
      color: c.inkSoft,
    },
    tagPlus: { color: c.plus, borderColor: c.plus },
    panel: { padding: 20, borderRadius: 20, backgroundColor: c.tint, gap: 12 },
    panelTitle: {
      fontSize: 24,
      fontWeight: '800',
      letterSpacing: -0.6,
      color: c.ink,
      marginBottom: 4,
    },
    tick: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
    tickDot: { width: 10, height: 10, borderRadius: 5, marginTop: 7, backgroundColor: c.accent },
    tickText: { flex: 1, fontSize: 16, lineHeight: 23, color: c.ink },
    status: { marginTop: 8, padding: 16, borderRadius: 8, backgroundColor: c.surface, gap: 6 },
    statusLabel: { fontWeight: '800', color: c.ink },
    statusText: { color: c.inkSoft, lineHeight: 21 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    chip: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 16,
      borderRadius: 999,
      backgroundColor: c.surface,
      borderWidth: 2,
      borderColor: c.surface,
    },
    chipPressed: { borderColor: c.blue },
    chipText: { fontWeight: '700', color: c.ink },
    button: {
      minHeight: 48,
      borderRadius: 999,
      backgroundColor: c.blue,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 20,
    },
    buttonPressed: { opacity: 0.85 },
    buttonText: { color: c.paper, fontWeight: '800' },
  });
