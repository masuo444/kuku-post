export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { saveTransfer, TransferMeta } from "@/lib/metadata";

const MAX_FILE_SIZE = 1 * 1024 * 1024 * 1024; // 1GB
const MAX_FILES = 10;
const MAX_TOTAL_SIZE = 2 * 1024 * 1024 * 1024; // 2GB
const MAX_NAME_LENGTH = 255;
const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i;

type InFile = { name: unknown; size: unknown; type: unknown };

// Display name: strip control chars and path separators, cap length.
function cleanFilename(name: string): string {
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, "").replace(/[\\/]/g, "_").trim();
  const noDots = cleaned.replace(/^\.+/, "");
  return (noDots || "file").slice(0, MAX_NAME_LENGTH);
}

// Object-key segment: conservative charset so keys can never escape the transfer prefix.
function keySegment(name: string): string {
  const seg = name.normalize("NFC").replace(/[^\p{L}\p{N}._ -]/gu, "_").replace(/\.{2,}/g, "_");
  return seg.slice(0, 120) || "file";
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const files = body?.files as InFile[] | undefined;
    const expiryDays = body?.expiryDays;

    if (!files || !Array.isArray(files) || files.length === 0) {
      return NextResponse.json({ error: "No files provided" }, { status: 400 });
    }

    if (files.length > MAX_FILES) {
      return NextResponse.json({ error: `Maximum ${MAX_FILES} files per upload` }, { status: 400 });
    }

    let totalSize = 0;
    for (const file of files) {
      if (
        !file ||
        typeof file.name !== "string" ||
        file.name.length === 0 ||
        file.name.length > 1024 ||
        typeof file.size !== "number" ||
        !Number.isSafeInteger(file.size) ||
        file.size < 0
      ) {
        return NextResponse.json({ error: "Invalid file entry" }, { status: 400 });
      }
      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json({ error: "File exceeds 1GB limit" }, { status: 400 });
      }
      totalSize += file.size;
    }

    if (totalSize > MAX_TOTAL_SIZE) {
      return NextResponse.json({ error: "Total size exceeds 2GB limit" }, { status: 400 });
    }

    const days = [1, 3].includes(expiryDays) ? expiryDays : 3;
    const transferId = nanoid(12);
    const shareToken = nanoid(10);
    const uploadSecret = nanoid(32);
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

    const fileMetas = files.map((file) => {
      const filename = cleanFilename(file.name as string);
      const r2Key = `${transferId}/${nanoid(8)}_${keySegment(filename)}`;
      const type = typeof file.type === "string" && MIME_RE.test(file.type) ? file.type : "application/octet-stream";
      return {
        filename,
        sizeBytes: file.size as number,
        mimeType: type,
        r2Key,
      };
    });

    const meta: TransferMeta = {
      transferId,
      shareToken,
      expiresAt,
      createdAt: new Date().toISOString(),
      downloadCount: 0,
      files: fileMetas,
      uploadSecret,
      sealed: false,
    };

    await saveTransfer(meta);

    return NextResponse.json({
      transferId,
      uploadSecret,
      expiryDays: days,
      uploadUrls: fileMetas.map((f) => ({
        filename: f.filename,
        r2Key: f.r2Key,
        contentType: f.mimeType,
        multipart: false,
      })),
    });
  } catch (err) {
    console.error("Init error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
