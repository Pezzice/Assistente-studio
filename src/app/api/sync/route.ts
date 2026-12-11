import { NextResponse } from "next/server";
import { parseSyncState, type SyncState } from "@/lib/family-sync";
import { getJson, setJson, storeConfigured, SYNC_KEY } from "@/lib/store";

export const dynamic = "force-dynamic";



/** The phone sends its state here (protected by the family PIN in the middleware). */
export async function POST(req: Request) {
  if (!storeConfigured()) return NextResponse.json({ error: "Archivio non configurato su Vercel" }, { status: 503 });
  let state: SyncState;
  try {
    state = parseSyncState(await req.json());
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
  await setJson(SYNC_KEY, { ...state, receivedAt: new Date().toISOString() });
  return NextResponse.json({ ok: true });
}

export async function GET() {
  if (!storeConfigured()) return NextResponse.json({ error: "Archivio non configurato su Vercel" }, { status: 503 });
  return NextResponse.json(await getJson(SYNC_KEY));
}


