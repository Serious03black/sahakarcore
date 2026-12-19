import { prisma, type Db } from '../database/prisma';

/** Cached access to `system_settings` (short TTL so admin changes apply quickly). */
const cache = new Map<string, { value: string; at: number }>();
const TTL = 30_000;

export async function getSetting(key: string, fallback: string, db: Db = prisma): Promise<string> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const row = await db.system_settings.findUnique({ where: { setting_key: key } });
  const value = row?.value ?? fallback;
  cache.set(key, { value, at: Date.now() });
  return value;
}

export async function getNumberSetting(key: string, fallback: number): Promise<number> {
  const v = Number(await getSetting(key, String(fallback)));
  return Number.isFinite(v) ? v : fallback;
}

export async function getBoolSetting(key: string, fallback: boolean): Promise<boolean> {
  return (await getSetting(key, String(fallback))) === 'true';
}

export function clearSettingsCache(key?: string) {
  if (key) cache.delete(key);
  else cache.clear();
}
