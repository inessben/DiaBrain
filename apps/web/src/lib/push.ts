'use client';

import { client } from './diabrain';
import { deviceSettings } from './platform';

export type PushState = 'unsupported' | 'install-first' | 'denied' | 'off' | 'on';

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true;

export const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);

export async function pushState(): Promise<PushState> {
  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    // Safari sur iPhone et iPad n'active le push que pour une application installée.
    return isIos() && !isStandalone() ? 'install-first' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'denied';
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return 'unsupported';
  const subscription = await registration.pushManager.getSubscription();
  return subscription && (await deviceSettings.get('push-device')) ? 'on' : 'off';
}

/** Le premier abonnement d'un navigateur peut prendre plusieurs dizaines de secondes. */
const SUBSCRIBE_TIMEOUT_MS = 60_000;

function decodeKey(base64url: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function enablePush(): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return pushState();
  const { vapidPublicKey } = await client.online<{ vapidPublicKey: string | null }>(
    'GET',
    '/v1/me/push-devices/web-config',
  );
  if (!vapidPublicKey) {
    throw new Error('Les notifications du navigateur ne sont pas configurées sur ce serveur.');
  }
  const registration = await navigator.serviceWorker.ready;
  const subscription = await Promise.race([
    registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeKey(vapidPublicKey),
    }),
    new Promise<never>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error(
              'Le service de notifications du navigateur ne répond pas. Réessayez plus tard.',
            ),
          ),
        SUBSCRIBE_TIMEOUT_MS,
      ),
    ),
  ]);
  const { endpoint, keys } = subscription.toJSON();
  const device = await client.online<{ id: string }>('POST', '/v1/me/push-devices', {
    body: { platform: 'web', subscription: { endpoint, keys }, label: deviceName() },
  });
  // Les notifications antérieures à l'activation restent dans l'application.
  await deviceSettings.set('push-last', new Date().toISOString());
  await deviceSettings.set('push-device', device.id);
  return 'on';
}

/** Désinscrit ce navigateur ; hors ligne, l'abonnement local est tout de même supprimé. */
export async function disablePush(): Promise<void> {
  const id = await deviceSettings.get('push-device');
  if (id) await client.api.request('DELETE', `/v1/me/push-devices/${id}`).catch(() => undefined);
  await deviceSettings.set('push-device', null);
  const registration = await navigator.serviceWorker?.getRegistration();
  const subscription = await registration?.pushManager?.getSubscription();
  await subscription?.unsubscribe();
}

/** Nom affiché dans la liste des appareils connectés. */
export function deviceName(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Navigateur';
  const system = isIos()
    ? 'iPhone ou iPad'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac/.test(ua)
          ? 'Mac'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'appareil';
  return `${browser} sur ${system}`;
}
