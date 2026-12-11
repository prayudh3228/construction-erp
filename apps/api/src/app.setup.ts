import { type INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { json, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { clientHeaderMiddleware } from './auth/client-header.middleware';
import { requestContextMiddleware } from './common/request-context';
import { ENV } from './config/config.module';
import { type Env } from './config/env';

export const API_PREFIX = 'api';

/**
 * Safety net: money crosses the API as paise strings. Most services convert with toString();
 * any bigint that still reaches the JSON writer is sent the same way instead of failing with 500.
 */
function serializeBigIntAsString(): void {
  const proto = BigInt.prototype as unknown as { toJSON?: () => string };
  if (typeof proto.toJSON === 'function') return;
  Object.defineProperty(BigInt.prototype, 'toJSON', {
    value(this: bigint) {
      return this.toString();
    },
    configurable: true,
    writable: true,
  });
}

/** Shared app wiring used by main.ts, the OpenAPI script and the tests, so they never drift. */
export function configureApp(app: INestApplication): void {
  const env = app.get<Env>(ENV);
  serializeBigIntAsString();
  app.setGlobalPrefix(API_PREFIX);
  if (env.TRUST_PROXY) (app as NestExpressApplication).set('trust proxy', 1);
  // A party import file (up to 500 rows read in the browser) may be bigger than other requests.
  app.use(`/${API_PREFIX}/parties/import`, json({ limit: '2mb' }));
  // A BOQ sheet (up to 5,000 lines read in the browser) is bigger than other requests too.
  app.use(`/${API_PREFIX}/boqs/import`, json({ limit: '3mb' }));
  // Document uploads (application/octet-stream) are read in the controller, after sign-in and
  // permission checks, never by a body parser here (see documents/upload-body.ts).
  // Room for a 256 KB logo sent as a data URL (base64 adds a third); everything else is small.
  (app as NestExpressApplication).useBodyParser('json', { limit: '400kb' });
  app.use(helmet());
  app.use(requestContextMiddleware);
  app.use(cookieParser());
  app.use(clientHeaderMiddleware);
  // API answers can carry tokens, secrets, temporary passwords and business data: never cache.
  app.use(`/${API_PREFIX}`, (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.enableCors({ origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()), credentials: true });
  app.enableShutdownHooks();
}

export function buildOpenApi(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Construction ERP API')
    .setDescription('REST API for the construction ERP. Money fields are integer paise as strings.')
    .setVersion(app.get<Env>(ENV).APP_VERSION)
    .build();
  return SwaggerModule.createDocument(app, config);
}
