import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { client } from './diabrain';
import { refreshNotifications } from './notifications';

/**
 * Application fermée : le système réveille DiaBrain de temps en temps (fréquence décidée par
 * iOS et Android) pour envoyer les modifications en attente et prolonger les rappels programmés.
 */
const TASK = 'diabrain-sync';

TaskManager.defineTask(TASK, async () => {
  try {
    await client.load();
    if (client.getState().status === 'ready') await client.sync();
    await refreshNotifications();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerBackgroundSync(): Promise<void> {
  if ((await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available)
    return;
  await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 60 });
}
