// Storage for creator-submissions: signed upload links, reading a saved text, checking a file's size, cleanup.
// Everything is under submissions/{payeeId}/{submissionId}/ (core.ts), which the app's storage rules never expose to listeners.
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const s3 = new S3Client({});
const bucket = () => {
  const b = process.env.STORAGE_BUCKET_NAME;
  if (!b) throw new Error('Storage is not configured');
  return b;
};
const LINK_SECONDS = 300;

export const signedDownload = (key: string) =>
  getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: LINK_SECONDS });

export const signedUpload = (key: string, contentType: string) =>
  getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType }), { expiresIn: LINK_SECONDS });

// Size of a stored file, or null if it is not there. A signed upload link cannot cap the size, so the handler checks it afterwards.
export async function fileSize(key: string): Promise<number | null> {
  try {
    const r = await s3.send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    return r.ContentLength ?? 0;
  } catch (e: any) {
    if (e?.name === 'NotFound' || e?.$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
}
export async function readText(key: string): Promise<string> {
  const r = await s3.send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  return (await r.Body?.transformToString('utf-8')) ?? '';
}
export async function deleteFiles(keys: string[]): Promise<void> {
  await Promise.all(keys.map(Key => s3.send(new DeleteObjectCommand({ Bucket: bucket(), Key }))));
}
