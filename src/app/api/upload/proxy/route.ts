export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { r2 } from "@/lib/r2";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { authorizeUpload } from "@/lib/metadata";

const bucket = process.env.CF_R2_BUCKET_NAME!;
const PROXY_MAX_BYTES = 4.5 * 1024 * 1024; // Vercel function body limit

export async function POST(request: NextRequest) {
  try {
    const declared = Number(request.headers.get("content-length") || "0");
    if (declared > PROXY_MAX_BYTES) {
      return NextResponse.json({ error: "Too large" }, { status: 413 });
    }

    const formData = await request.formData();
    const file = formData.get("file");
    const r2Key = formData.get("r2Key");

    if (!(file instanceof File) || typeof r2Key !== "string") {
      return NextResponse.json({ error: "Missing file or r2Key" }, { status: 400 });
    }

    const auth = await authorizeUpload(formData.get("transferId"), formData.get("uploadSecret"), r2Key);
    if (!auth?.file) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (file.size !== auth.file.sizeBytes) {
      return NextResponse.json({ error: "Size mismatch" }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    await r2.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: auth.file.r2Key,
        Body: buffer,
        ContentType: auth.file.mimeType,
      })
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Proxy upload error:", err);
    return NextResponse.json({ error: "Upload failed" }, { status: 500 });
  }
}
