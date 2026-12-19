import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import { env } from '../../config/env';
import { getSetting } from '../../shared/settings';
import { label, txnLabel, type Lang } from '../../services/i18n';
import { accountStatement } from '../accounts/statement.service';

/**
 * PDF statements. Marathi needs a Unicode font with Devanagari glyphs
 * (PDF_FONT_PATH, e.g. Noto Sans Devanagari). Without one, the statement
 * falls back to English labels so it is never rendered as empty boxes.
 */
function fonts(doc: PDFKit.PDFDocument, lang: Lang): Lang {
  const regular = env.PDF_FONT_PATH && fs.existsSync(env.PDF_FONT_PATH) ? env.PDF_FONT_PATH : null;
  const bold = env.PDF_FONT_BOLD_PATH && fs.existsSync(env.PDF_FONT_BOLD_PATH) ? env.PDF_FONT_BOLD_PATH : regular;
  if (regular) {
    doc.registerFont('body', regular);
    doc.registerFont('bold', bold!);
    return lang;
  }
  doc.registerFont('body', 'Helvetica');
  doc.registerFont('bold', 'Helvetica-Bold');
  return 'en';
}

const fmt = (v: string) => Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function statementPdf(accountId: number, from: string | undefined, to: string | undefined, requestedLang: Lang): Promise<Buffer> {
  const st = await accountStatement(accountId, from, to);
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Statement ${st.account.accountNo}`, Author: 'SahakarCore' } });
  const lang = fonts(doc, requestedLang);
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const name = await getSetting(lang === 'mr' ? 'institution.name_mr' : 'institution.name', 'SahakarCore');
  const address = await getSetting('institution.address', '');
  doc.font('bold').fontSize(15).text(name, { align: 'center' });
  doc.font('body').fontSize(9).fillColor('#555').text(address, { align: 'center' }).fillColor('#000');
  doc.moveDown(0.6).font('bold').fontSize(12).text(label('ACCOUNT_STATEMENT', lang), { align: 'center' });
  doc.moveDown(0.8).font('body').fontSize(9.5);

  const info: [string, string][] = [
    [label('CUSTOMER', lang), `${st.customer.full_name}`],
    [label('CUSTOMER_NO', lang), st.customer.customer_no],
    [label('ACCOUNT_NO', lang), st.account.accountNo],
    [label('PRODUCT', lang), lang === 'mr' ? st.account.productNameMr : st.account.productName],
    [label('PERIOD', lang), `${st.from}  -  ${st.to}`],
    [label('OPENING_BALANCE', lang), fmt(st.openingBalance)],
  ];
  const startY = doc.y;
  info.forEach(([k, v], i) => {
    const x = i % 2 === 0 ? 40 : 300;
    const y = startY + Math.floor(i / 2) * 15;
    doc.font('bold').text(`${k}:`, x, y, { continued: true }).font('body').text(` ${v}`);
  });
  doc.y = startY + Math.ceil(info.length / 2) * 15 + 10;

  const cols = [
    { key: 'DATE', x: 40, w: 62 },
    { key: 'PARTICULARS', x: 102, w: 190 },
    { key: 'REFERENCE', x: 292, w: 85 },
    { key: 'DEBIT', x: 377, w: 58, align: 'right' as const },
    { key: 'CREDIT', x: 435, w: 58, align: 'right' as const },
    { key: 'BALANCE', x: 493, w: 62, align: 'right' as const },
  ];
  const header = () => {
    const y = doc.y;
    doc.rect(40, y - 2, 515, 16).fill('#e5e7eb').fillColor('#000');
    cols.forEach((c) => doc.font('bold').fontSize(8.5).text(label(c.key, lang), c.x + 2, y + 1, { width: c.w - 4, align: c.align ?? 'left' }));
    doc.y = y + 18;
  };
  header();
  doc.font('body').fontSize(8.5);
  if (!st.entries.length) doc.text(label('NO_TRANSACTIONS', lang), 40, doc.y, { width: 515, align: 'center' });
  for (const e of st.entries) {
    if (doc.y > 770) {
      doc.addPage();
      header();
      doc.font('body').fontSize(8.5);
    }
    const y = doc.y;
    const vals = [e.date!, `${txnLabel(e.txnType, lang)}${e.narration ? ` - ${e.narration}` : ''}`.slice(0, 80), e.txnNo, e.debit === '0.00' ? '' : fmt(e.debit), e.credit === '0.00' ? '' : fmt(e.credit), fmt(e.balance)];
    let h = 0;
    cols.forEach((c, i) => {
      doc.text(vals[i], c.x + 2, y, { width: c.w - 4, align: c.align ?? 'left' });
      h = Math.max(h, doc.y - y);
    });
    doc.y = y + Math.max(h, 12) + 2;
    doc.moveTo(40, doc.y - 1).lineTo(555, doc.y - 1).strokeColor('#eee').stroke();
  }
  doc.moveDown(0.6).font('bold').fontSize(9.5).text(`${label('CLOSING_BALANCE', lang)}: ${fmt(st.closingBalance)}`, 40, doc.y, { align: 'right', width: 515 });
  doc.moveDown(1.2).font('body').fontSize(8).fillColor('#666').text(`${label('GENERATED_ON', lang)}: ${new Date().toLocaleString('en-IN', { timeZone: env.APP_TIMEZONE })}`, 40);
  doc.text(label('COMPUTER_GENERATED', lang), 40);
  doc.end();
  return done;
}
