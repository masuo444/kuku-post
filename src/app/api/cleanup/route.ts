export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { listAllTransferIds, getTransferById, deleteTransfer } from "@/lib/metadata";

// Only callable with `Authorization: Bearer <CRON_SECRET>` (Vercel Cron sends this
// automatically when the CRON_SECRET env var is set). Fails closed if unset.
function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") || "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function cleanup(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const ids = await listAllTransferIds();
    let deleted = 0;

    for (const id of ids) {
      const meta = await getTransferById(id);
      if (!meta) continue;

      if (new Date(meta.expiresAt) < new Date()) {
        await deleteTransfer(meta);
        deleted++;
      }
    }

    return NextResponse.json({ deleted });
  } catch {
    return NextResponse.json({ error: "Cleanup failed" }, { status: 500 });
  }
}

export const GET = cleanup;
export const DELETE = cleanup;
