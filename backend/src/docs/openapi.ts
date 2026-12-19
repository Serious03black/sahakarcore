import type { Router } from 'express';

interface Layer {
  route?: { path: string | string[]; methods: Record<string, boolean>; stack: { name: string; handle: { name?: string } }[] };
}

/** Converts Express `:param` paths to OpenAPI `{param}` paths. */
const toOpenApiPath = (p: string) => p.replace(/:([A-Za-z0-9_]+)/g, '{$1}');

/**
 * Builds the OpenAPI 3 document by walking the mounted routers, so the
 * documented route list can never drift from the implemented one.
 * Request/response bodies follow the uniform envelope documented below;
 * per-route field validation lives in the zod schemas next to each route.
 */
export function buildOpenApi(mounts: { path: string; router: Router; tag: string }[]) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const m of mounts) {
    for (const layer of (m.router as unknown as { stack: Layer[] }).stack) {
      if (!layer.route) continue;
      const routePaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const rp of routePaths) {
        const full = toOpenApiPath(`/api/v1${m.path}${rp === '/' ? '' : rp}`) || '/';
        const params = [...full.matchAll(/\{([^}]+)\}/g)].map((x) => ({ name: x[1], in: 'path', required: true, schema: { type: 'string' } }));
        for (const method of Object.keys(layer.route.methods)) {
          const isPublic = m.path === '/auth' && /login|mfa\/verify|refresh|activate|forgot|reset-password|signup/.test(rp) || rp === '/public';
          paths[full] ??= {};
          paths[full][method] = {
            tags: [m.tag],
            summary: `${method.toUpperCase()} ${full.replace('/api/v1', '')}`,
            parameters: params,
            ...(['post', 'put', 'patch'].includes(method) ? { requestBody: { content: { 'application/json': { schema: { type: 'object' } } } } } : {}),
            responses: {
              200: { description: 'Success envelope', content: { 'application/json': { schema: { $ref: '#/components/schemas/Success' } } } },
              400: { $ref: '#/components/responses/Error' },
              401: { $ref: '#/components/responses/Error' },
              403: { $ref: '#/components/responses/Error' },
              404: { $ref: '#/components/responses/Error' },
              409: { $ref: '#/components/responses/Error' },
              422: { $ref: '#/components/responses/Error' },
            },
            ...(isPublic ? { security: [] } : {}),
          };
        }
      }
    }
  }
  paths['/api/v1/payments/webhooks/{provider}'] = {
    post: {
      tags: ['Payments'],
      summary: 'Payment provider webhook (raw body, signature verified; not callable by clients)',
      parameters: [{ name: 'provider', in: 'path', required: true, schema: { type: 'string' } }],
      security: [],
      responses: { 200: { description: 'Acknowledged' }, 401: { $ref: '#/components/responses/Error' } },
    },
  };

  return {
    openapi: '3.0.3',
    info: {
      title: 'SahakarCore API',
      version: '1.0.0',
      description: [
        'Shared REST API for the SahakarCore admin and customer portals.',
        '',
        '* Auth: `Authorization: Bearer <access token>`; refresh token is an httpOnly cookie on `/api/v1/auth`.',
        '* Cookie-authenticated endpoints (refresh, logout) require `X-CSRF-Token` matching the `sc_csrf` cookie.',
        '* Money is always sent and returned as a decimal string ("1500.00"), never a float.',
        '* Financial POSTs require an `idempotencyKey` (8-80 chars): a retry with the same key returns the original result.',
        '* Errors: `{ success:false, error:{ code, message, details }, requestId }` with stable `code` values.',
      ].join('\n'),
    },
    servers: [{ url: '/' }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      schemas: {
        Success: { type: 'object', properties: { success: { type: 'boolean', example: true }, data: {}, meta: { type: 'object' } } },
        Error: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: {} } },
            requestId: { type: 'string' },
          },
        },
      },
      responses: { Error: { description: 'Error envelope', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } },
    },
    paths,
  };
}
