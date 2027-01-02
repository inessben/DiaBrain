import {
  FEATURE_GROUP_LABELS,
  FEATURES,
  MEDICAL_DISCLAIMER,
  PLAN_LABELS,
  getFeature,
  type FeatureGroup,
} from '@diabrain/core';
import { type Href } from 'expo-router';
import { SectionList, Text, View } from 'react-native';
import { LegalLinks } from '../../components/legal';
import { Screen } from '../../components/screen';
import { MyBrain } from '../../components/screens';
import { LinkButton, LinkRow, Subtitle, Title, useStyles } from '../../components/ui';
import { useDiaBrain } from '../../lib/diabrain';

const GROUPS: FeatureGroup[] = ['daily', 'outings', 'documents', 'family'];

const SECTIONS = GROUPS.map((group) => ({
  group,
  title: FEATURE_GROUP_LABELS[group],
  data: FEATURES.filter((f) => f.group === group),
}));

export default function HomeScreen() {
  const { status } = useDiaBrain();
  if (status === 'loading') return null;
  return status === 'ready' ? <MySpace /> : <Welcome />;
}

const MORE = ['dia-travel', 'dia-vault'] as const;

/** Accueil connecté : ce qu'il y a à faire, puis les modules absents de la barre du bas. */
function MySpace() {
  return (
    <Screen feature="my-brain" title="Mon espace">
      {(props) => (
        <>
          <MyBrain {...props} />
          <Subtitle>Autres écrans</Subtitle>
          <LinkButton
            label="Carte d'urgence"
            href={getFeature('emergency-card').path as Href}
            kind="urgent"
            icon="emergency"
          />
          <View>
            {MORE.map((id) => {
              const f = getFeature(id);
              return <LinkRow key={id} feature={id} label={f.name} href={f.path as Href} />;
            })}
          </View>
        </>
      )}
    </Screen>
  );
}

function Welcome() {
  const { s, colors } = useStyles();
  const emergency = getFeature('emergency-card');

  return (
    <SectionList
      style={{ backgroundColor: colors.paper }}
      contentContainerStyle={{ padding: 24, paddingBottom: 64 }}
      sections={SECTIONS}
      keyExtractor={(f) => f.id}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <View style={{ gap: 24, paddingTop: 24 }}>
          <Title>Moins de choses à garder en tête</Title>
          <Text style={s.soft}>
            Le sac à vérifier, le stock qui baisse, l&apos;ordonnance à renouveler : DiaBrain
            s&apos;occupe de l&apos;organisation que le diabète de type 1 impose.
          </Text>
          <View style={{ gap: 12 }}>
            <LinkButton label="Créer un compte" href="/inscription" kind="primary" />
            <LinkButton label="Se connecter" href="/connexion" />
            <LinkButton
              label="Carte d'urgence"
              href={emergency.path as Href}
              kind="urgent"
              icon="emergency"
            />
          </View>
        </View>
      }
      renderSectionHeader={({ section }) => (
        <View style={{ marginTop: 56, marginBottom: 8 }}>
          <Subtitle>{section.title}</Subtitle>
        </View>
      )}
      renderItem={({ item }) => (
        <LinkRow
          feature={item.id}
          label={item.name}
          detail={item.summary}
          note={item.minPlan === 'plus' ? PLAN_LABELS.plus : undefined}
          href={item.path as Href}
        />
      )}
      ListFooterComponent={
        <View style={{ marginTop: 56, gap: 16 }}>
          <Text style={s.soft}>{MEDICAL_DISCLAIMER}</Text>
          <View>
            <LegalLinks />
          </View>
        </View>
      }
    />
  );
}
