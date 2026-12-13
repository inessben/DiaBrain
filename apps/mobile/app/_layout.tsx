import { Stack } from 'expo-router';

export default function RootLayout() {
  return (
    <Stack screenOptions={{ headerTintColor: '#3b5bdb' }}>
      <Stack.Screen name="index" options={{ title: 'DiaBrain' }} />
    </Stack>
  );
}
