import { FEATURES, MEDICAL_DISCLAIMER, PLAN_LABELS } from '@diabrain/core';
import { Link } from 'expo-router';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

export default function HomeScreen() {
  return (
    <FlatList
      contentContainerStyle={styles.list}
      data={FEATURES}
      keyExtractor={(f) => f.id}
      ListHeaderComponent={
        <Link href="/urgence" asChild>
          <Pressable style={styles.emergency} accessibilityRole="button">
            <Text style={styles.emergencyText}>Carte d&apos;urgence</Text>
          </Pressable>
        </Link>
      }
      renderItem={({ item }) => (
        <Link
          href={{ pathname: '/[...slug]', params: { slug: item.path.slice(1).split('/') } }}
          asChild
        >
          <Pressable style={styles.card}>
            <Text style={styles.title}>{item.name}</Text>
            <Text style={styles.summary}>{item.summary}</Text>
            {item.minPlan === 'plus' && <Text style={styles.badge}>{PLAN_LABELS.plus}</Text>}
          </Pressable>
        </Link>
      )}
      ListFooterComponent={<Text style={styles.disclaimer}>{MEDICAL_DISCLAIMER}</Text>}
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, backgroundColor: '#f7f8fb' },
  emergency: { backgroundColor: '#c92a2a', borderRadius: 12, padding: 14, marginBottom: 16 },
  emergencyText: { color: '#fff', fontWeight: '700', textAlign: 'center', fontSize: 16 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e6ef',
  },
  title: { fontSize: 17, fontWeight: '600', color: '#1c2233' },
  summary: { marginTop: 4, color: '#5b647a' },
  badge: { marginTop: 8, color: '#a6630c', fontWeight: '600', fontSize: 12 },
  disclaimer: { marginTop: 24, color: '#5b647a', fontSize: 12 },
});
