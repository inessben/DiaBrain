import { ApiError, listOf, planLocalReminders, type Reminder, type State } from '@diabrain/client';
import { PUSH_TEXT } from '@diabrain/core';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { client } from './diabrain';
import { deviceSettings } from './platform';

/**
 * Deux voies complémentaires :
 * - les rappels sont programmés sur le téléphone et sonnent sans réseau ;
 * - le reste (documents, partages, rappels modifiés ailleurs) arrive en push.
 * Le téléphone déclare à l'API ce qu'il fait sonner lui-même, pour ne pas notifier deux fois.
 */
const CHANNEL = 'rappels';
const PREFIX = 'reminder:';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export type NotificationState = 'on' | 'off' | 'denied';

export async function notificationState(): Promise<NotificationState> {
  const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  if (!granted) return canAskAgain ? 'off' : 'denied';
  return (await deviceSettings.get('notifications')) === 'on' ? 'on' : 'off';
}

async function createChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Rappels et nouvelles',
    importance: Notifications.AndroidImportance.HIGH,
    // Contenu masqué sur l'écran verrouillé si le téléphone est réglé ainsi.
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
}

export async function enableNotifications(): Promise<NotificationState> {
  // Android 13 et plus : le canal doit exister avant la demande d'autorisation.
  await createChannel();
  const { granted } = await Notifications.requestPermissionsAsync();
  if (!granted) return notificationState();
  await deviceSettings.set('notifications', 'on');
  await refreshNotifications();
  return 'on';
}

export async function disableNotifications(): Promise<void> {
  await deviceSettings.set('notifications', 'off');
  const id = await deviceSettings.get('push-device');
  if (id) await client.api.request('DELETE', `/v1/me/push-devices/${id}`).catch(() => undefined);
  await forgetRegistration();
  await exclusive(() => schedule([]));
}

async function forgetRegistration() {
  await deviceSettings.set('push-device', null);
  await deviceSettings.set('push-token', null);
  await deviceSettings.set('coverage', null);
}

/** Push : seulement sur un vrai téléphone, avec un projet EAS configuré (app.json, extra.eas). */
export const pushConfigured = () =>
  Device.isDevice && typeof Constants.expoConfig?.extra?.eas?.projectId === 'string';

async function registerPush(): Promise<string | null> {
  if (!pushConfigured()) return null;
  const projectId = Constants.expoConfig!.extra!.eas.projectId as string;
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  const known = await deviceSettings.get('push-device');
  if (known && (await deviceSettings.get('push-token')) === token) return known;
  const { id } = await client.api.request<{ id: string }>('POST', '/v1/me/push-devices', {
    body: { platform: 'expo', token, label: deviceName() },
  });
  await deviceSettings.set('push-token', token);
  await deviceSettings.set('push-device', id);
  await deviceSettings.set('coverage', null);
  return id;
}

const remindersOf = (state: State): Reminder[] =>
  state.scope
    .filter((s) => s.readable.includes('reminders'))
    .flatMap((s) => listOf(state.tables, 'reminder', s.profileId));

async function remindersMuted(): Promise<boolean> {
  try {
    const { categories } = await client.api.request<{
      categories: { id: string; muted: boolean }[];
    }>('GET', '/v1/me/notifications/preferences');
    const muted = categories.some((c) => c.id === 'reminders' && c.muted);
    await deviceSettings.set('reminders-muted', String(muted));
    return muted;
  } catch {
    return (await deviceSettings.get('reminders-muted')) === 'true';
  }
}

let tail: Promise<unknown> = Promise.resolve();
/** Une seule programmation à la fois : deux passages simultanés se doubleraient. */
function exclusive<T>(run: () => Promise<T>): Promise<T> {
  const result = tail.then(run);
  tail = result.catch(() => undefined);
  return result;
}

/** Met les rappels programmés et l'inscription push en accord avec les données du téléphone. */
export const refreshNotifications = () =>
  exclusive(async () => {
    const state = client.getState();
    if (state.status === 'loading') return;
    // Accord retiré : le service est suspendu, le téléphone ne sonne plus non plus.
    if (state.status !== 'ready' || state.consentRequired || (await notificationState()) !== 'on') {
      await schedule([]);
      // Session terminée : la prochaine connexion déclarera de nouveau ce téléphone.
      if (state.status !== 'ready') await forgetRegistration();
      return;
    }
    const muted = await remindersMuted();
    const plan = planLocalReminders(muted ? [] : remindersOf(state), new Date(), state.scope);
    await schedule(plan.items);
    try {
      const device = await registerPush();
      if (!device) return;
      // La date de fin avance à chaque passage : elle est redéclarée au plus une fois par jour.
      const signature = JSON.stringify([plan.coverage.reminders, plan.coverage.until.slice(0, 10)]);
      if ((await deviceSettings.get('coverage')) === signature) return;
      await client.api.request('PUT', `/v1/me/push-devices/${device}/local-reminders`, {
        body: plan.coverage,
      });
      await deviceSettings.set('coverage', signature);
    } catch (err) {
      // Inscription supprimée côté serveur : ce téléphone se déclarera de nouveau.
      if (err instanceof ApiError && err.status === 404) await forgetRegistration();
      // Hors ligne ou push indisponible : les rappels programmés suffisent, nouvel essai ensuite.
    }
  });

async function schedule(items: { id: string; title: string; at: Date }[]): Promise<void> {
  const detailed = (await deviceSettings.get('show-details')) === 'true';
  const wanted = new Map(items.map((i) => [i.id, i]));
  for (const { identifier, content } of await Notifications.getAllScheduledNotificationsAsync()) {
    if (!identifier.startsWith(PREFIX)) continue;
    const item = wanted.get(identifier);
    const title = detailed && item ? item.title : PUSH_TEXT.reminders.title;
    if (item && content.title === title) wanted.delete(identifier);
    else await Notifications.cancelScheduledNotificationAsync(identifier);
  }
  for (const { id, title, at } of wanted.values()) {
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: {
        title: detailed ? title : PUSH_TEXT.reminders.title,
        body: detailed ? 'Rappel DiaBrain' : PUSH_TEXT.reminders.body,
        sound: true,
        data: { url: '/rappels' },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: at,
        channelId: CHANNEL,
      },
    });
  }
}

/** Écran ouvert par une notification : celui du rappel, sinon la liste. */
export const targetOf = (response: Notifications.NotificationResponse) =>
  response.notification.request.content.data?.url === '/rappels' ? '/rappels' : '/notifications';

export const deviceName = () =>
  Device.modelName ?? (Platform.OS === 'ios' ? 'iPhone ou iPad' : 'Téléphone Android');
