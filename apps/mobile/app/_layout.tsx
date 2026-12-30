import * as Notifications from 'expo-notifications';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { registerBackgroundSync } from '../lib/background';
import { startClient, useDiaBrain } from '../lib/diabrain';
import { refreshNotifications, targetOf } from '../lib/notifications';
import { usePalette } from '../theme';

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
function useNotificationTap() {
  const response = Notifications.useLastNotificationResponse();
  const { status } = useDiaBrain();
  useEffect(() => {
    if (!response || status !== 'ready') return;
    router.push(targetOf(response));
    Notifications.clearLastNotificationResponse();
  }, [response, status]);
}

export default function RootLayout() {
  const { colors, dark } = usePalette();
  useEffect(startClient, []);
  useEffect(() => void registerBackgroundSync().catch(() => undefined), []);
  useScheduledReminders();
  useNotificationTap();
  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.paper },
          headerTintColor: colors.blue,
          headerTitleStyle: { color: colors.ink, fontWeight: '800' },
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
