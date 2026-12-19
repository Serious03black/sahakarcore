import crypto from 'node:crypto';
import { env, isProd } from '../../config/env';
import { randomToken, safeEqual } from '../../shared/crypto';

/**
 * Payment gateway adapter contract. A real provider (Razorpay, PayU, Cashfree,
 * a bank's UPI collect API, ...) is added by implementing this interface and
 * registering it below. Funds are NEVER posted from a browser redirect:
 * only from a signature-verified webhook (or a server-side status check).
 */
export interface GatewayEvent {
  eventId: string;
  orderId: string;
  providerTxnId?: string;
  status: 'SUCCESS' | 'FAILED';
  amount: string;
  eventType: string;
}

export interface PaymentProvider {
  name: string;
  createOrder(input: { requestNo: string; amount: string; customerRef: string }): Promise<{ providerOrderId: string; checkoutUrl: string }>;
  verifySignature(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): boolean;
  parseEvent(rawBody: Buffer): GatewayEvent;
  refund(input: { providerTxnId: string; amount: string }): Promise<{ status: 'SUCCESS' | 'PENDING' | 'FAILED'; providerRefundId?: string }>;
}

/**
 * DEVELOPMENT SANDBOX ONLY. Simulates a hosted checkout page and sends an
 * HMAC-SHA256 signed webhook exactly like a real gateway would. Refused in
 * production (see config/env.ts).
 */
export class SandboxProvider implements PaymentProvider {
  name = 'sandbox';
  async createOrder(input: { requestNo: string; amount: string }) {
    const providerOrderId = `sbx_order_${randomToken(12)}`;
    return { providerOrderId, checkoutUrl: `${env.API_PUBLIC_URL}/api/v1/payments/sandbox/checkout/${providerOrderId}?ref=${input.requestNo}` };
  }
  sign(rawBody: Buffer | string) {
    return crypto.createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET).update(rawBody).digest('hex');
  }
  verifySignature(rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
    const sig = headers['x-sandbox-signature'];
    return typeof sig === 'string' && safeEqual(sig, this.sign(rawBody));
  }
  parseEvent(rawBody: Buffer): GatewayEvent {
    const b = JSON.parse(rawBody.toString('utf8'));
    return { eventId: String(b.event_id), orderId: String(b.order_id), providerTxnId: b.payment_id, status: b.status === 'captured' ? 'SUCCESS' : 'FAILED', amount: String(b.amount), eventType: String(b.event) };
  }
  async refund(input: { providerTxnId: string }) {
    return { status: 'SUCCESS' as const, providerRefundId: `sbx_rfnd_${input.providerTxnId.slice(-8)}` };
  }
}

const registry: Record<string, PaymentProvider> = { sandbox: new SandboxProvider() };

export function provider(name = env.PAYMENT_PROVIDER): PaymentProvider {
  const p = registry[name];
  if (!p) throw new Error(`Payment provider "${name}" is not implemented (integration PENDING)`);
  if (isProd && name === 'sandbox') throw new Error('sandbox provider disabled in production');
  return p;
}
