export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { authorizeUpload, getObjectSize, saveTransfer } from "@/lib/metadata";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const auth = await authorizeUpload(body?.transferId, body?.uploadSecret);
    if (!auth) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { meta } = auth;

    // Verify every object exists with exactly the declared size (declared sizes are
    // what the 1GB/2GB limits were checked against at init).
    const sizes = await Promise.all(meta.files.map((f) => getObjectSize(f.r2Key)));
    const bad = meta.files.some((f, i) => sizes[i] !== f.sizeBytes);
    if (bad) {
      return NextResponse.json({ error: "Upload incomplete or size mismatch" }, { status: 400 });
    }

    meta.sealed = true;
    await saveTransfer(meta);

    const totalSize = meta.files.reduce((sum, f) => sum + f.sizeBytes, 0);

    return NextResponse.json({
      shareToken: meta.shareToken,
      fileCount: meta.files.length,
      totalSize,
      expiresAt: meta.expiresAt,
    });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
