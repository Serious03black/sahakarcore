import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../config/env';
import { prisma } from '../../database/prisma';
import { requirePermission, staff } from '../../middleware/auth';
import { validate } from '../../middleware/common';
import { ah, idParam, ok } from '../../shared/http';
import { badRequest, forbidden, notFound } from '../../shared/errors';
import { auditReq } from '../audit/audit.service';
import { addKyc, DOC_TYPES, kycInput, readEncryptedFile, storeEncryptedFile } from './kyc.service';

export const kycRouter = Router();
kycRouter.use(...staff);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

export async function refreshKycStatus(customerId: number) {
  const records = await prisma.customer_kyc.findMany({ where: { customer_id: customerId } });
  const verified = records.some((r) => r.status === 'VERIFIED');
  const allRejected = records.length > 0 && records.every((r) => r.status === 'REJECTED');
  const kyc_status = verified ? 'VERIFIED' : allRejected ? 'REJECTED' : 'PENDING';
  const c = await prisma.customers.findUniqueOrThrow({ where: { id: customerId } });
  const nextStatus =
    verified && (c.status === 'REGISTERED' || c.status === 'KYC_PENDING')
      ? 'ACTIVE'
      : c.status === 'REGISTERED' && records.length
        ? 'KYC_PENDING'
        : c.status;
  await prisma.customers.update({
    where: { id: customerId },
    data: { kyc_status, status: nextStatus },
  });
}

kycRouter.post(
  '/customers/:id/kyc',
  requirePermission('kyc.manage'),
  validate(idParam, 'params'),
  validate(kycInput),
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const c = await prisma.customers.findFirst({ where: { id, deleted_at: null } });
    if (!c) throw notFound('CUSTOMER_NOT_FOUND');
    const rec = await prisma.$transaction((tx) => addKyc(tx, id, req.body));
    await refreshKycStatus(id);
    await auditReq(req, 'KYC_ADDED', 'CUSTOMER', id, { idType: req.body.idType, last4: rec.id_number_last4 });
    ok(res, rec, 201);
  }),
);

kycRouter.post(
  '/kyc/:id/verify',
  requirePermission('kyc.verify'),
  validate(idParam, 'params'),
  validate(z.object({ status: z.enum(['VERIFIED', 'REJECTED']), remarks: z.string().trim().max(255).optional() })),
  ah(async (req, res) => {
    const rec = await prisma.customer_kyc.findUnique({ where: { id: Number(req.params.id) }, include: { customer: true } });
    if (!rec) throw notFound('KYC_NOT_FOUND');
    // Maker-checker: the employee who registered the customer cannot verify their KYC.
    if (rec.customer.created_by === req.auth!.userId) throw forbidden('SELF_VERIFICATION_NOT_ALLOWED');
    if (req.body.status === 'REJECTED' && !req.body.remarks) throw badRequest('COMMENTS_REQUIRED');
    const updated = await prisma.customer_kyc.update({
      where: { id: rec.id },
      data: { status: req.body.status, remarks: req.body.remarks, verified_by: req.auth!.userId, verified_at: new Date() },
      select: { id: true, id_type: true, id_number_last4: true, status: true, remarks: true, verified_at: true },
    });
    await refreshKycStatus(rec.customer_id);
    await auditReq(req, `KYC_${req.body.status}`, 'CUSTOMER', rec.customer_id, { kycId: rec.id, remarks: req.body.remarks });
    ok(res, updated);
  }),
);

kycRouter.post(
  '/customers/:id/documents',
  requirePermission('documents.upload'),
  upload.single('file'),
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const meta = z.object({ docType: z.enum(DOC_TYPES), kycId: z.coerce.number().int().positive().optional() }).parse(req.body);
    if (!req.file) throw badRequest('FILE_REQUIRED');
    const c = await prisma.customers.findFirst({ where: { id, deleted_at: null } });
    if (!c) throw notFound('CUSTOMER_NOT_FOUND');
    if (meta.kycId && !(await prisma.customer_kyc.findFirst({ where: { id: meta.kycId, customer_id: id } }))) throw notFound('KYC_NOT_FOUND');
    const stored = await storeEncryptedFile(req.file.buffer);
    const doc = await prisma.customer_documents.create({
      data: {
        customer_id: id,
        kyc_id: meta.kycId,
        doc_type: meta.docType,
        original_name: req.file.originalname.replace(/[^\w.\- ]/g, '_').slice(0, 200),
        storage_key: stored.storageKey,
        mime_type: stored.mime,
        size_bytes: stored.size,
        sha256: stored.sha,
        encryption_iv: stored.iv,
        auth_tag: stored.tag,
        uploaded_by: req.auth!.userId,
      },
      select: { id: true, doc_type: true, original_name: true, mime_type: true, size_bytes: true, created_at: true },
    });
    await auditReq(req, 'DOCUMENT_UPLOADED', 'CUSTOMER', id, { docId: doc.id, docType: meta.docType });
    ok(res, doc, 201);
  }),
);

kycRouter.get(
  '/documents/:id/download',
  requirePermission('documents.read'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const doc = await prisma.customer_documents.findFirst({ where: { id: Number(req.params.id), deleted_at: null } });
    if (!doc) throw notFound('DOCUMENT_NOT_FOUND');
    const buf = await readEncryptedFile(doc.storage_key, doc.encryption_iv, doc.auth_tag);
    await prisma.document_access_logs.create({ data: { document_id: doc.id, user_id: req.auth!.userId, action: 'DOWNLOAD', ip_address: req.ctx.ip.slice(0, 45) } });
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `attachment; filename="${doc.original_name.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
  }),
);

kycRouter.delete(
  '/documents/:id',
  requirePermission('documents.upload', 'kyc.verify'),
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const doc = await prisma.customer_documents.update({ where: { id: Number(req.params.id) }, data: { deleted_at: new Date() } });
    await auditReq(req, 'DOCUMENT_DELETED', 'CUSTOMER', doc.customer_id, { docId: doc.id });
    ok(res, { deleted: true });
  }),
);
