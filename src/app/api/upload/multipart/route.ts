export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import {
  createMultipartUpload,
  createPresignedPartUrl,
  completeMultipartUpload,
  abortMultipartUpload,
} from "@/lib/r2";
import { authorizeUpload } from "@/lib/metadata";

const MIN_PART_SIZE = 5 * 1024 * 1024; // S3/R2 minimum (except last part)
const MAX_PARTS = 10000;

function maxPartsFor(sizeBytes: number) {
  return Math.min(MAX_PARTS, Math.max(1, Math.ceil(sizeBytes / MIN_PART_SIZE)));
}

function isUploadId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= 1024;
}

// POST: create multipart upload or presign a part
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const action = body?.action;

    const auth = await authorizeUpload(body?.transferId, body?.uploadSecret, body?.r2Key);
    if (!auth?.file) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const file = auth.file;

    if (action === "create") {
      const uploadId = await createMultipartUpload(file.r2Key, file.mimeType);
      return NextResponse.json({ uploadId });
    }

    if (action === "presign-part") {
      const { uploadId, partNumber } = body;
      if (
        !isUploadId(uploadId) ||
        !Number.isInteger(partNumber) ||
        partNumber < 1 ||
        partNumber > maxPartsFor(file.sizeBytes)
      ) {
        return NextResponse.json({ error: "Invalid params" }, { status: 400 });
      }
      const url = await createPresignedPartUrl(file.r2Key, uploadId, partNumber);
      return NextResponse.json({ url });
    }

    if (action === "complete") {
      const { uploadId, parts } = body;
      if (
        !isUploadId(uploadId) ||
        !Array.isArray(parts) ||
        parts.length === 0 ||
        parts.length > maxPartsFor(file.sizeBytes) ||
        !parts.every(
          (p: unknown) =>
            !!p &&
            Number.isInteger((p as { PartNumber: unknown }).PartNumber) &&
            typeof (p as { ETag: unknown }).ETag === "string"
        )
      ) {
        return NextResponse.json({ error: "Invalid params" }, { status: 400 });
      }
      const cleanParts = (parts as { PartNumber: number; ETag: string }[]).map((p) => ({
        PartNumber: p.PartNumber,
        ETag: p.ETag,
      }));
      await completeMultipartUpload(file.r2Key, uploadId, cleanParts);
      return NextResponse.json({ ok: true });
    }

    if (action === "abort") {
      if (isUploadId(body.uploadId)) {
        await abortMultipartUpload(file.r2Key, body.uploadId);
      }
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    console.error("Multipart error:", err);
    return NextResponse.json({ error: "Multipart operation failed" }, { status: 500 });
  }
}
