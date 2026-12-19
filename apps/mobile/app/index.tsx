import {
  FEATURE_GROUP_LABELS,
  FEATURES,
  MEDICAL_DISCLAIMER,
  PLAN_LABELS,
  getFeature,
  type Feature,
  type FeatureGroup,
} from '@diabrain/core';
import { Link } from 'expo-router';
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { usePalette, type Palette } from '../theme';

const GROUPS: FeatureGroup[] = ['daily', 'outings', 'documents', 'family'];

const SECTIONS = GROUPS.map((group) => ({
  group,
  title: FEATURE_GROUP_LABELS[group],
  data: FEATURES.filter((f) => f.group === group),
}));

function slugOf(feature: Feature) {
  return feature.path.slice(1).split('/');
}

export default function HomeScreen() {
  const { colors } = usePalette();
  const s = styles(colors);
  const emergency = getFeature('emergency-card');

  return (
    <SectionList
      style={s.screen}
      contentContainerStyle={s.content}
      sections={SECTIONS}
      keyExtractor={(f) => f.id}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <View>
          <Text style={s.title} accessibilityRole="header">
            Moins de choses à garder en tête<Text style={s.dot}>.</Text>
          </Text>
          <Link
            href={{ pathname: '/[...slug]', params: { slug: slugOf(emergency) } }}
            asChild
          >
            <Pressable
              accessibilityRole="link"
              accessibilityHint={emergency.summary}
              style={({ pressed }) => [s.emergency, pressed && s.emergencyPressed]}
            >
              <Text style={s.emergencyText}>Ouvrir la carte d&apos;urgence</Text>
            </Pressable>
          </Link>
        </View>
      }
      renderSectionHeader={({ section }) => (
        <Text style={s.groupTitle} accessibilityRole="header">
          {section.title}
        </Text>
      )}
      renderItem={({ item, index }) => (
        <Link href={{ pathname: '/[...slug]', params: { slug: slugOf(item) } }} asChild>
          <Pressable
            accessibilityRole="link"
            style={({ pressed }) => [s.row, index === 0 && s.rowFirst, pressed && s.rowPressed]}
          >
            <View style={s.rowHead}>
              <Text style={s.rowName}>{item.name}</Text>
              {item.minPlan === 'plus' && <Text style={s.plus}>{PLAN_LABELS.plus}</Text>}
            </View>
            <Text style={s.rowSummary}>{item.summary}</Text>
          </Pressable>
        </Link>
      )}
      ListFooterComponent={<Text style={s.disclaimer}>{MEDICAL_DISCLAIMER}</Text>}
    />
  );
}

const styles = (c: Palette) =>
  StyleSheet.create({
    screen: { backgroundColor: c.paper },
    content: { padding: 20, paddingBottom: 40 },
    title: {
      fontSize: 34,
      lineHeight: 36,
      fontWeight: '800',
      letterSpacing: -1,
      color: c.ink,
      marginTop: 8,
    },
    dot: { color: c.accent },
    emergency: {
      marginTop: 24,
      minHeight: 56,
      borderRadius: 999,
      backgroundColor: c.urgent,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 20,
    },
    emergencyPressed: { backgroundColor: c.urgentPressed },
    emergencyText: { color: c.onUrgent, fontWeight: '800', fontSize: 17 },
    groupTitle: {
      marginTop: 32,
      marginBottom: 4,
      fontSize: 16,
      fontWeight: '800',
      color: c.blue,
    },
    row: {
      minHeight: 64,
      paddingVertical: 16,
      paddingHorizontal: 4,
      borderBottomWidth: StyleSheet.hairlineWidth * 2,
      borderBottomColor: c.line,
    },
    rowFirst: { borderTopWidth: 2, borderTopColor: c.ink },
    rowPressed: { backgroundColor: c.tint },
    rowHead: { flexDirection: 'row', alignItems: 'baseline', gap: 12 },
    rowName: { flexShrink: 1, fontSize: 20, fontWeight: '800', letterSpacing: -0.4, color: c.ink },
    plus: { fontSize: 13, fontWeight: '700', color: c.plus },
    rowSummary: { marginTop: 4, fontSize: 15, lineHeight: 21, color: c.inkSoft },
    disclaimer: { marginTop: 32, fontSize: 13, lineHeight: 19, color: c.inkSoft },
  });
