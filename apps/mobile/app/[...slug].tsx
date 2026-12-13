import { FEATURES, PLAN_LABELS } from '@diabrain/core';
import { Stack, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

/** Écran provisoire de chaque module, remplacé au fil de son implémentation. */
export default function FeatureScreen() {
  const { slug } = useLocalSearchParams<{ slug: string[] }>();
  const path = `/${([] as string[]).concat(slug ?? []).join('/')}`;
  const feature = FEATURES.find((f) => f.path === path);

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: feature?.name ?? 'Introuvable' }} />
      {feature ? (
        <>
          <Text style={styles.summary}>{feature.summary}</Text>
          <Text style={styles.plan}>Offre : {PLAN_LABELS[feature.minPlan]}</Text>
          <Text style={styles.summary}>Module en cours de construction.</Text>
        </>
      ) : (
        <Text style={styles.summary}>Cette page n&apos;existe pas.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, gap: 12, backgroundColor: '#f7f8fb' },
  summary: { fontSize: 16, color: '#1c2233' },
  plan: { color: '#a6630c', fontWeight: '600' },
});
