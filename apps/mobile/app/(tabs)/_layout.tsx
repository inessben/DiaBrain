import type { FeatureId } from '@diabrain/core';
import { Tabs, router } from 'expo-router';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FeatureIcon } from '../../components/icons';
import { IconButton } from '../../components/ui';
import { useDiaBrain } from '../../lib/diabrain';
import { type, usePalette } from '../../theme';

const TABS: [name: string, label: string, icon: FeatureId][] = [
  ['index', 'Accueil', 'my-brain'],
  ['stocks', 'Stocks', 'stocks'],
  ['sacs/index', 'Sacs', 'smart-bags'],
  ['sacs/verification', 'Vérifier', 'ready-check'],
  ['rappels', 'Rappels', 'reminders'],
];

/** En haut à droite, comme sur le site : ce qui sert parfois, à portée de tous les onglets. */
function HeaderTools() {
  const { colors } = usePalette();
  const { unread } = useDiaBrain();
  return (
    <View style={{ flexDirection: 'row', paddingRight: 12 }}>
      <View>
        <IconButton
          icon="bell"
          label={unread > 0 ? `Notifications, ${unread} non lues` : 'Notifications'}
          onPress={() => router.push('/notifications')}
        />
        {unread > 0 && (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 9,
              right: 9,
              width: 12,
              height: 12,
              borderRadius: 6,
              borderWidth: 2,
              borderColor: colors.paper,
              backgroundColor: colors.accent,
            }}
          />
        )}
      </View>
      <IconButton icon="settings" label="Réglages" onPress={() => router.push('/reglages')} />
    </View>
  );
}

/** Écrans du quotidien, gardés ouverts, sous le pouce. */
export default function TabsLayout() {
  const { colors } = usePalette();
  const { status } = useDiaBrain();
  const { bottom } = useSafeAreaInsets();
  const signedIn = status === 'ready';
  const tint = (focused: boolean) => (focused ? colors.accent : colors.inkSoft);
  const options = (label: string, icon: FeatureId) => ({
    title: 'DiaBrain.',
    tabBarAccessibilityLabel: label,
    tabBarIcon: ({ focused }: { focused: boolean }) => (
      <FeatureIcon id={icon} color={tint(focused)} />
    ),
    tabBarLabel: ({ focused }: { focused: boolean }) => (
      <Text
        numberOfLines={1}
        // Cinq libellés sur la largeur d'un téléphone : au-delà, ils seraient coupés.
        maxFontSizeMultiplier={1.1}
        style={[focused ? type.strong : type.text, { color: tint(focused), letterSpacing: -0.4 }]}
      >
        {label}
      </Text>
    ),
  });
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.paper },
        headerTitleAlign: 'left',
        headerTitleStyle: {
          fontFamily: type.subtitle.fontFamily,
          fontSize: type.subtitle.fontSize,
          color: colors.ink,
        },
        headerShadowVisible: false,
        headerRight: signedIn ? () => <HeaderTools /> : undefined,
        sceneStyle: { backgroundColor: colors.paper },
        tabBarStyle: signedIn
          ? {
              height: 68 + bottom,
              paddingTop: 6,
              backgroundColor: colors.surface,
              borderTopColor: colors.line,
              borderTopWidth: 1,
            }
          : { display: 'none' },
        tabBarItemStyle: { paddingHorizontal: 0 },
        tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.inkSoft,
      }}
    >
      <Tabs.Screen name="index" options={options(TABS[0]![1], TABS[0]![2])} />
      {/* Ouvert pendant le chargement : un lien direct vers un onglet garde sa destination. */}
      <Tabs.Protected guard={signedIn || status === 'loading'}>
        {TABS.slice(1).map(([name, label, icon]) => (
          <Tabs.Screen key={name} name={name} options={options(label, icon)} />
        ))}
      </Tabs.Protected>
    </Tabs>
  );
}
