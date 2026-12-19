import crypto from 'node:crypto';
import { env } from '../config/env';

const KEY = Buffer.from(env.DATA_ENCRYPTION_KEY, 'base64');

/** AES-256-GCM encrypt a short string. Output: base64(iv).base64(tag).base64(ciphertext) */
export function encryptString(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
}

export function decryptString(payload: string): string {
  const [iv, tag, data] = payload.split('.').map((p) => Buffer.from(p, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/** Encrypt a file buffer; returns ciphertext + iv + tag (stored in DB). */
export function encryptBuffer(buf: Buffer): { data: Buffer; iv: string; tag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const data = Buffer.concat([cipher.update(buf), cipher.final()]);
  return { data, iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex') };
}

export function decryptBuffer(data: Buffer, ivHex: string, tagHex: string): Buffer {
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/** Keyed hash used to detect duplicate KYC identifiers without decrypting them. */
export function pepperedHash(value: string): string {
  return crypto.createHmac('sha256', env.DATA_HASH_PEPPER).update(value).digest('hex');
}

export const sha256 = (v: string | Buffer): string => crypto.createHash('sha256').update(v).digest('hex');
export const randomToken = (bytes = 32): string => crypto.randomBytes(bytes).toString('base64url');
export const uuid = (): string => crypto.randomUUID();

/** Cryptographically random numeric code (OTP / activation code). */
export function randomDigits(length: number): string {
  let out = '';
  while (out.length < length) out += crypto.randomInt(0, 10).toString();
  return out;
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Masking helpers so sensitive values are never displayed in full. */
export const maskMobile = (m?: string | null) => (m ? m.replace(/.(?=.{4})/g, '*') : m ?? null);
export const maskEmail = (e?: string | null) => {
  if (!e) return e ?? null;
  const [u, d] = e.split('@');
  return `${u.slice(0, 2)}***@${d}`;
};
export const maskAccount = (a?: string | null) => (a ? a.replace(/.(?=.{4})/g, 'X') : a ?? null);
