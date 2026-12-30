import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import swaggerJsdoc from 'swagger-jsdoc';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const options = {
  definition: {
    openapi: '3.0.3',
    info: {
      title: 'AI Powered Social Hub API',
      version: '0.1.0',
      description:
        'Multi-tenant SaaS API for WhatsApp messaging, dynamic fields, interactive PDF template placement, and personalized PDF generation. Phase 1 foundation includes PostgreSQL schema, JWT + refresh auth, active sessions, tenant isolation, RBAC permissions, and health diagnostics.',
    },
    servers: [
      {
        url: '/api/v1',
        description: 'API v1 Base Path',
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas: {
        ApiSuccess: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            message: { type: 'string', example: 'Request completed successfully' },
            data: { type: 'object', nullable: true },
            meta: { type: 'object', nullable: true },
            timestamp: { type: 'string', format: 'date-time' },
          },
        },
        ApiError: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string', example: 'VALIDATION_ERROR' },
                message: { type: 'string', example: 'Invalid request input' },
                details: { type: 'object', nullable: true },
              },
            },
            requestId: { type: 'string', example: 'a1b2c3d4' },
            timestamp: { type: 'string', format: 'date-time' },
          },
        },
        OptimisticConcurrencyField: {
          type: 'object',
          properties: {
            expectedUpdatedAt: {
              type: 'string',
              format: 'date-time',
              description: 'Optional ISO timestamp for optimistic concurrency; returns 409 STALE_RECORD if row changed.',
            },
          },
        },
      },
      parameters: {
        IdempotencyKeyHeader: {
          in: 'header',
          name: 'Idempotency-Key',
          required: false,
          schema: { type: 'string', pattern: '^[\\w-]{8,64}$' },
          description: 'Optional idempotency key (TTL 24h). Repeat requests return stored response with Idempotent-Replay: true.',
        },
      },
    },
  },
  apis: [path.resolve(__dirname, '../modules/**/*.routes.js').replace(/\\/g, '/')],
};

export const swaggerOptions = options;

function loadSwaggerSpec() {
  try {
    const liveSpec = swaggerJsdoc(options);
    if (liveSpec?.paths && Object.keys(liveSpec.paths).length > 0) {
      return liveSpec;
    }
  } catch {
    // Fall back to pre-generated OpenAPI JSON in bundled serverless runtimes
  }

  try {
    const generatedPath = path.resolve(__dirname, './openapi.generated.json');
    if (fs.existsSync(generatedPath)) {
      const parsed = JSON.parse(fs.readFileSync(generatedPath, 'utf8'));
      if (parsed?.paths && Object.keys(parsed.paths).length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore fallback read errors
  }

  return swaggerJsdoc({ ...options, apis: [] });
}

export const swaggerSpec = loadSwaggerSpec();
