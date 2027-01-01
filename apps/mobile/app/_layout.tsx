import { OpenSans_400Regular } from '@expo-google-fonts/open-sans/400Regular';
import { OpenSans_600SemiBold } from '@expo-google-fonts/open-sans/600SemiBold';
import { useFonts } from 'expo-font';
import * as Notifications from 'expo-notifications';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { registerBackgroundSync } from '../lib/background';
import { startClient, useDiaBrain } from '../lib/diabrain';
import { refreshNotifications, targetOf } from '../lib/notifications';
import { type, usePalette } from '../theme';

/** Rappels reprogrammés dès qu'ils changent, ici ou sur un autre appareil. */
function useScheduledReminders() {
  const { status, tables, scope, problem, consentRequired } = useDiaBrain();
  const signature = JSON.stringify([
    status,
    problem,
    consentRequired,
    scope.map((s) => [s.profileId, s.timeZone]),
    Object.values(tables.reminder).map((r) => [r.id, r.updatedAt, r.active, r.firstAt, r.title]),
  ]);
  useEffect(() => {
    if (status !== 'loading') void refreshNotifications().catch(() => undefined);
  }, [signature, status]);
}

/** Notification touchée, application ouverte ou fermée : ouvre l'écran concerné. */
function useNotificationTap(mounted: boolean) {
  const response = Notifications.useLastNotificationResponse();
  const { status } = useDiaBrain();
  useEffect(() => {
    if (!mounted || !response || status !== 'ready') return;
    router.push(targetOf(response));
    Notifications.clearLastNotificationResponse();
  }, [mounted, response, status]);
}

const HEADER = { fontFamily: type.strong.fontFamily, fontSize: type.strong.fontSize };

export default function RootLayout() {
  const { colors, dark } = usePalette();
  const [loaded, fontError] = useFonts({ OpenSans_400Regular, OpenSans_600SemiBold });
  // Police illisible : la police du système prend le relais plutôt que de bloquer l'application.
  const mounted = loaded || fontError !== null;
  useEffect(startClient, []);
  useEffect(() => void registerBackgroundSync().catch(() => undefined), []);
  useScheduledReminders();
  useNotificationTap(mounted);
  if (!mounted) return null;
  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.paper },
          headerTintColor: colors.accent,
          headerTitleStyle: { ...HEADER, color: colors.ink },
          headerBackTitleStyle: HEADER,
          headerShadowVisible: false,
          headerBackTitle: 'Retour',
          title: '',
          contentStyle: { backgroundColor: colors.paper },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      </Stack>
    </>
  );
}
