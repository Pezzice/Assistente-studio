import "server-only";

/**
 * Small key-value store on Upstash Redis (Vercel Marketplace → Storage → Upstash for Redis).
 * Accepts both the names Vercel sets (KV_REST_API_*) and Upstash's own (UPSTASH_REDIS_REST_*).
 */
const url = () => process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const token = () => process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

export const storeConfigured = () => Boolean(url() && token());

async function command(args: string[]): Promise<unknown> {
  if (!storeConfigured()) throw new Error("Archivio non configurato");
  const res = await fetch(url()!, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "content-type": "application/json" },
    body: JSON.stringify(args),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as { result?: unknown; error?: string };
  if (!res.ok || body.error) throw new Error(`Archivio: ${body.error ?? `HTTP ${res.status}`}`);
  return body.result;
}

export async function getJson<T>(key: string): Promise<T | null> {
  const raw = await command(["GET", key]);
  return typeof raw === "string" ? (JSON.parse(raw) as T) : null;
}

export async function setJson(key: string, value: unknown): Promise<void> {
  await command(["SET", key, JSON.stringify(value)]);
}
export const SYNC_KEY = "assistente-studio:stato";
