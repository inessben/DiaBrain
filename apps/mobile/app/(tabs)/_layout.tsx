import { Tabs } from 'expo-router';
import { useDiaBrain } from '../../lib/diabrain';
import { usePalette } from '../../theme';

const TABS = [
  ['index', 'Accueil'],
  ['stocks', 'Stocks'],
  ['sacs/index', 'Sacs'],
  ['sacs/verification', 'Vérifier'],
  ['rappels', 'Rappels'],
] as const;

/** Écrans du quotidien, gardés ouverts. Libellés seuls, comme sur la PWA : aucune icône. */
export default function TabsLayout() {
  const { colors } = usePalette();
  const { status } = useDiaBrain();
  const signedIn = status === 'ready';
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.paper },
        headerTitleStyle: { color: colors.ink, fontWeight: '800' },
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: colors.paper },
        tabBarStyle: signedIn
          ? { backgroundColor: colors.surface, borderTopColor: colors.line, borderTopWidth: 2 }
          : { display: 'none' },
        tabBarActiveTintColor: colors.blue,
        tabBarInactiveTintColor: colors.inkSoft,
        tabBarIconStyle: { display: 'none' },
        tabBarLabelPosition: 'beside-icon',
        tabBarLabelStyle: { fontSize: 14, fontWeight: '700', marginLeft: 0 },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'DiaBrain', tabBarLabel: TABS[0][1] }} />
      {/* Ouvert pendant le chargement : un lien direct vers un onglet garde sa destination. */}
      <Tabs.Protected guard={signedIn || status === 'loading'}>
        {TABS.slice(1).map(([name, title]) => (
          <Tabs.Screen key={name} name={name} options={{ title: 'DiaBrain', tabBarLabel: title }} />
        ))}
      </Tabs.Protected>
    </Tabs>
  );
}
