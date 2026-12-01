import { r2 } from "./r2";
import {
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { timingSafeEqual } from "crypto";

const bucket = process.env.CF_R2_BUCKET_NAME!;

export interface FileMeta {
  filename: string;
  sizeBytes: number;
  mimeType: string;
  r2Key: string;
}

export interface TransferMeta {
  transferId: string;
  shareToken: string;
  expiresAt: string;
  createdAt: string;
  downloadCount: number;
  files: FileMeta[];
  /** Secret returned only to the uploader; required to upload/complete. Never sent to downloaders. */
  uploadSecret?: string;
  /** false while uploading, true after /api/upload/complete verified every object. Legacy transfers lack it. */
  sealed?: boolean;
}

// Upload endpoints accept writes only for this long after init.
export const UPLOAD_WINDOW_MS = 6 * 60 * 60 * 1000;

const TRANSFER_ID_RE = /^[A-Za-z0-9_-]{12}$/;
const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{10}$/;

export function isValidTransferId(id: unknown): id is string {
  return typeof id === "string" && TRANSFER_ID_RE.test(id);
}

export function isValidShareToken(token: unknown): token is string {
  return typeof token === "string" && SHARE_TOKEN_RE.test(token);
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Authorize an upload operation: the caller must present the transfer's upload secret,
 * the transfer must still be open (not sealed, within the upload window), and the key
 * must be one of the keys the server issued at init. Prevents overwriting arbitrary
 * bucket objects (including _meta/ and _tokens/) or other users' files.
 */
export async function authorizeUpload(
  transferId: unknown,
  uploadSecret: unknown,
  r2Key?: unknown
): Promise<{ meta: TransferMeta; file?: FileMeta } | null> {
  if (!isValidTransferId(transferId) || typeof uploadSecret !== "string") return null;
  const meta = await getTransferById(transferId);
  if (!meta || !meta.uploadSecret || meta.sealed !== false) return null;
  if (!safeEqual(meta.uploadSecret, uploadSecret)) return null;
  if (Date.now() - new Date(meta.createdAt).getTime() > UPLOAD_WINDOW_MS) return null;
  if (r2Key === undefined) return { meta };
  const file = meta.files.find((f) => f.r2Key === r2Key);
  if (!file) return null;
  return { meta, file };
}

/** Returns the stored object size, or null if missing. */
export async function getObjectSize(key: string): Promise<number | null> {
  try {
    const res = await r2.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return typeof res.ContentLength === "number" ? res.ContentLength : null;
  } catch {
    return null;
  }
}

function metaKey(transferId: string) {
  return `_meta/${transferId}.json`;
}

function tokenKey(shareToken: string) {
  return `_tokens/${shareToken}`;
}

export async function saveTransfer(meta: TransferMeta): Promise<void> {
  const body = JSON.stringify(meta);

  await Promise.all([
    r2.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: metaKey(meta.transferId),
        Body: body,
        ContentType: "application/json",
      })
    ),
    r2.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: tokenKey(meta.shareToken),
        Body: meta.transferId,
        ContentType: "text/plain",
      })
    ),
  ]);
}

export async function getTransferById(transferId: string): Promise<TransferMeta | null> {
  if (!isValidTransferId(transferId)) return null;
  try {
    const res = await r2.send(
      new GetObjectCommand({ Bucket: bucket, Key: metaKey(transferId) })
    );
    const text = await res.Body!.transformToString();
    return JSON.parse(text) as TransferMeta;
  } catch {
    return null;
  }
}

export async function getTransferByToken(shareToken: string): Promise<TransferMeta | null> {
  if (!isValidShareToken(shareToken)) return null;
  try {
    const res = await r2.send(
      new GetObjectCommand({ Bucket: bucket, Key: tokenKey(shareToken) })
    );
    const transferId = await res.Body!.transformToString();
    return getTransferById(transferId);
  } catch {
    return null;
  }
}

export async function deleteTransfer(meta: TransferMeta): Promise<void> {
  const keysToDelete = [
    metaKey(meta.transferId),
    tokenKey(meta.shareToken),
    ...meta.files.map((f) => f.r2Key),
  ];

  for (let i = 0; i < keysToDelete.length; i += 1000) {
    const batch = keysToDelete.slice(i, i + 1000);
    await r2.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: batch.map((Key) => ({ Key })) },
      })
    );
  }
}

export async function listAllTransferIds(): Promise<string[]> {
  const ids: string[] = [];
  let continuationToken: string | undefined;

  do {
    const res = await r2.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: "_meta/",
        ContinuationToken: continuationToken,
      })
    );

    for (const obj of res.Contents || []) {
      if (obj.Key) {
        const id = obj.Key.replace("_meta/", "").replace(".json", "");
        ids.push(id);
      }
    }

    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken);

  return ids;
}
