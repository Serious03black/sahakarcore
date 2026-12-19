import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Tx } from '../../database/prisma';
import { uploadDir } from '../../config/env';
import { badRequest, conflict } from '../../shared/errors';
import { encryptBuffer, encryptString, pepperedHash, sha256, uuid, decryptBuffer } from '../../shared/crypto';

export const ID_TYPES = ['AADHAAR', 'PAN', 'VOTER_ID', 'PASSPORT', 'DRIVING_LICENSE'] as const;
const FORMATS: Record<(typeof ID_TYPES)[number], RegExp> = {
  AADHAAR: /^\d{12}$/,
  PAN: /^[A-Z]{5}\d{4}[A-Z]$/,
  VOTER_ID: /^[A-Z]{3}\d{7}$/,
  PASSPORT: /^[A-Z]\d{7}$/,
  DRIVING_LICENSE: /^[A-Z]{2}\d{2}[A-Z0-9]{5,16}$/,
};

export const kycInput = z
  .object({ idType: z.enum(ID_TYPES), idNumber: z.string().trim().min(5).max(30) })
  .transform((v) => ({ ...v, idNumber: v.idNumber.replace(/[\s-]/g, '').toUpperCase() }))
  .refine((v) => FORMATS[v.idType].test(v.idNumber), { message: 'INVALID_ID_NUMBER_FORMAT', path: ['idNumber'] });

/**
 * Stores a KYC identifier encrypted (AES-256-GCM) with a keyed hash for
 * duplicate detection. Only the last 4 characters are ever returned to clients.
 */
export async function addKyc(tx: Tx, customerId: number, k: z.infer<typeof kycInput>) {
  const hash = pepperedHash(`${k.idType}:${k.idNumber}`);
  const dup = await tx.customer_kyc.findUnique({ where: { id_type_id_number_hash: { id_type: k.idType, id_number_hash: hash } }, include: { customer: { select: { customer_no: true } } } });
  if (dup) {
    if (dup.customer_id === customerId) throw conflict('KYC_ALREADY_RECORDED');
    throw conflict('KYC_DUPLICATE', 'This identity document is registered to another customer', { customerNo: dup.customer.customer_no });
  }
  return tx.customer_kyc.create({
    data: { customer_id: customerId, id_type: k.idType, id_number_enc: encryptString(k.idNumber), id_number_last4: k.idNumber.slice(-4), id_number_hash: hash },
    select: { id: true, id_type: true, id_number_last4: true, status: true, created_at: true },
  });
}

export const DOC_TYPES = ['PHOTO', 'SIGNATURE', 'ID_PROOF', 'ADDRESS_PROOF', 'INCOME_PROOF', 'OTHER'] as const;

/** Detect the real file type from magic bytes - never trust the client's mime type. */
export function sniffMime(buf: Buffer): string | null {
  if (buf.length >= 4 && buf.subarray(0, 4).toString('hex') === '25504446') return 'application/pdf';
  if (buf.length >= 3 && buf.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  return null;
}

export async function storeEncryptedFile(buf: Buffer) {
  const mime = sniffMime(buf);
  if (!mime) throw badRequest('FILE_TYPE_NOT_ALLOWED', 'Only PDF, JPEG and PNG files are accepted');
  const { data, iv, tag } = encryptBuffer(buf);
  const key = `${uuid()}.enc`;
  await fs.mkdir(uploadDir, { recursive: true });
  await fs.writeFile(path.join(uploadDir, key), data, { mode: 0o600 });
  return { storageKey: key, mime, iv, tag, sha: sha256(buf), size: buf.length };
}

export async function readEncryptedFile(storageKey: string, iv: string, tag: string) {
  if (!/^[0-9a-f-]{36}\.enc$/.test(storageKey)) throw badRequest('INVALID_STORAGE_KEY');
  const data = await fs.readFile(path.join(uploadDir, storageKey));
  return decryptBuffer(data, iv, tag);
}
