import { exportFileName } from '@diabrain/client';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { client } from './diabrain';

const folder = () => new Directory(Paths.cache, 'export');

/**
 * L'export contient des données de santé : il ne reste pas dans le cache. Il est effacé à la
 * prochaine ouverture des réglages, car Android rend la main avant la fin du partage.
 */
export function removeExport(): void {
  const directory = folder();
  if (directory.exists) directory.delete();
}

/** Ouvre la feuille de partage du téléphone : enregistrer le fichier ou l'envoyer. */
export async function shareExport(): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Ce téléphone ne peut pas partager de fichier. Faites l'export sur le web.");
  }
  const data = await client.online<unknown>('GET', '/v1/me/export');
  removeExport();
  const directory = folder();
  directory.create();
  const file = new File(directory, exportFileName(new Date()));
  file.create();
  file.writeSync(JSON.stringify(data, null, 2));
  await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json' });
}
