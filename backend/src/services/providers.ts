import nodemailer from 'nodemailer';
import { env, isProd, isTest } from '../config/env';
import { logger } from '../config/logger';

/**
 * Delivery provider adapters. "console" providers are for development only:
 * they print the message locally instead of sending it. Real SMTP is
 * supported via nodemailer; the HTTP SMS adapter is a generic interface whose
 * request format must be adapted to the chosen SMS vendor (PENDING).
 */
export interface DeliveryResult {
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  provider: string;
  error?: string;
}

export interface EmailProvider {
  name: string;
  send(to: string, subject: string, text: string): Promise<DeliveryResult>;
}
export interface SmsProvider {
  name: string;
  send(to: string, text: string): Promise<DeliveryResult>;
}

class ConsoleEmail implements EmailProvider {
  name = 'console';
  async send(to: string, subject: string, text: string): Promise<DeliveryResult> {
    if (isProd) return { status: 'SKIPPED', provider: this.name, error: 'console provider disabled in production' };
    if (!isTest) console.log(`\n[DEV EMAIL] to=${to} subject=${subject}\n${text}\n`);
    return { status: 'SENT', provider: this.name };
  }
}

class SmtpEmail implements EmailProvider {
  name = 'smtp';
  private transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  async send(to: string, subject: string, text: string): Promise<DeliveryResult> {
    try {
      await this.transport.sendMail({ from: env.SMTP_FROM, to, subject, text });
      return { status: 'SENT', provider: this.name };
    } catch (e: any) {
      logger.warn({ err: e?.message }, 'smtp send failed');
      return { status: 'FAILED', provider: this.name, error: String(e?.message ?? e).slice(0, 250) };
    }
  }
}

class ConsoleSms implements SmsProvider {
  name = 'console';
  async send(to: string, text: string): Promise<DeliveryResult> {
    if (isProd) return { status: 'SKIPPED', provider: this.name, error: 'console provider disabled in production' };
    if (!isTest) console.log(`\n[DEV SMS] to=${to}\n${text}\n`);
    return { status: 'SENT', provider: this.name };
  }
}

/** Generic JSON-over-HTTP SMS gateway adapter. Vendor-specific mapping is PENDING. */
class HttpSms implements SmsProvider {
  name = 'http';
  async send(to: string, text: string): Promise<DeliveryResult> {
    if (!env.SMS_HTTP_URL) return { status: 'SKIPPED', provider: this.name, error: 'SMS_HTTP_URL not configured' };
    try {
      const res = await fetch(env.SMS_HTTP_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.SMS_HTTP_API_KEY}` },
        body: JSON.stringify({ to, sender: env.SMS_SENDER_ID, message: text }),
      });
      return res.ok ? { status: 'SENT', provider: this.name } : { status: 'FAILED', provider: this.name, error: `HTTP ${res.status}` };
    } catch (e: any) {
      return { status: 'FAILED', provider: this.name, error: String(e?.message ?? e).slice(0, 250) };
    }
  }
}

export const emailProvider: EmailProvider = env.EMAIL_PROVIDER === 'smtp' ? new SmtpEmail() : new ConsoleEmail();
export const smsProvider: SmsProvider = env.SMS_PROVIDER === 'http' ? new HttpSms() : new ConsoleSms();
