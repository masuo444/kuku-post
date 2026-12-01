export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { createPresignedUploadUrl } from "@/lib/r2";
import { authorizeUpload } from "@/lib/metadata";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const auth = await authorizeUpload(body?.transferId, body?.uploadSecret, body?.r2Key);
    if (!auth?.file) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Content-Type comes from server-side metadata, not the request.
    const url = await createPresignedUploadUrl(auth.file.r2Key, auth.file.mimeType);

    return NextResponse.json({ url });
  } catch (err) {
    console.error("Presign error:", err);
    return NextResponse.json({ error: "Failed to create presigned URL" }, { status: 500 });
  }
}
