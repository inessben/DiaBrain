/** Stockage objet des fichiers DiaVault. Les fichiers ne transitent jamais par l'API. */
export interface ObjectStorage {
  /** URL signée et temporaire pour envoyer directement le fichier (PUT). */
  presignUpload(
    key: string,
    file: { contentType: string; contentLength: number },
  ): Promise<{ url: string; headers: Record<string, string>; expiresIn: number }>;
  /** URL signée et temporaire pour télécharger le fichier. */
  presignDownload(key: string): Promise<{ url: string; expiresIn: number }>;
  /** Taille réelle du fichier stocké, ou null s'il n'existe pas. */
  size(key: string): Promise<number | null>;
  /**
   * Contenu du fichier (traitement côté serveur : vérification, antivirus, empreinte),
   * ou null s'il n'existe pas. Refuse un fichier plus grand que `maxBytes`.
   */
  read(key: string, maxBytes: number): Promise<Buffer | null>;
  delete(keys: string[]): Promise<void>;
}
