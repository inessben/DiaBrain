import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { usePalette } from '../theme';

export default function RootLayout() {
  const { colors, dark } = usePalette();
  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.paper },
          headerTintColor: colors.blue,
          headerTitleStyle: { color: colors.ink, fontWeight: '800' },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.paper },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'DiaBrain' }} />
      </Stack>
    </>
  );
}
