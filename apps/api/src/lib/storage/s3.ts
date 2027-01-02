import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type ServerSideEncryption,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Env } from '../../config/env.js';
import type { ObjectStorage } from './types.js';

export function createS3Storage(env: Env): ObjectStorage {
  const client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    // Sinon le SDK signe une somme de contrôle du corps vide dans les URL d'envoi,
    // et le stockage rejette le vrai fichier (BadDigest).
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials:
      env.S3_ACCESS_KEY && env.S3_SECRET_KEY
        ? { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY }
        : undefined,
  });
  const Bucket = env.S3_BUCKET;
  const expiresIn = env.S3_URL_TTL_SECONDS;
  const sse: ServerSideEncryption | undefined =
    env.S3_SSE === 'none' ? undefined : (env.S3_SSE as ServerSideEncryption);

  return {
    async presignUpload(key, { contentType, contentLength }) {
      // Type et taille sont signés : le stockage refuse un fichier différent de celui déclaré.
      const command = new PutObjectCommand({
        Bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: contentLength,
        ServerSideEncryption: sse,
      });
      const url = await getSignedUrl(client, command, { expiresIn });
      const headers: Record<string, string> = { 'Content-Type': contentType };
      if (sse) headers['x-amz-server-side-encryption'] = sse;
      return { url, headers, expiresIn };
    },
    async presignDownload(key) {
      const url = await getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key }), {
        expiresIn,
      });
      return { url, expiresIn };
    },
    async size(key) {
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return head.ContentLength ?? 0;
      } catch (err) {
        if ((err as { name?: string }).name === 'NotFound') return null;
        throw err;
      }
    },
    async read(key, maxBytes) {
      try {
        const res = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        if ((res.ContentLength ?? 0) > maxBytes) throw new Error('Fichier trop volumineux.');
        const bytes = await res.Body!.transformToByteArray();
        if (bytes.length > maxBytes) throw new Error('Fichier trop volumineux.');
        return Buffer.from(bytes);
      } catch (err) {
        if ((err as { name?: string }).name === 'NoSuchKey') return null;
        throw err;
      }
    },
    async delete(keys) {
      if (keys.length === 0) return;
      for (let i = 0; i < keys.length; i += 1000) {
        await client.send(
          new DeleteObjectsCommand({
            Bucket,
            Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true },
          }),
        );
      }
    },
  };
}
