import { type INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { json, raw, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { clientHeaderMiddleware } from './auth/client-header.middleware';
import { requestContextMiddleware } from './common/request-context';
import { ENV } from './config/config.module';
import { type Env } from './config/env';

export const API_PREFIX = 'api';

/** Shared app wiring used by main.ts, the OpenAPI script and the tests, so they never drift. */
export function configureApp(app: INestApplication): void {
  const env = app.get<Env>(ENV);
  app.setGlobalPrefix(API_PREFIX);
  if (env.TRUST_PROXY) (app as NestExpressApplication).set('trust proxy', 1);
  // A party import file (up to 500 rows read in the browser) may be bigger than other requests.
  app.use(`/${API_PREFIX}/parties/import`, json({ limit: '2mb' }));
  // A BOQ sheet (up to 5,000 lines read in the browser) is bigger than other requests too.
  app.use(`/${API_PREFIX}/boqs/import`, json({ limit: '3mb' }));
  // Document uploads send the file itself (application/octet-stream), up to the server ceiling.
  // Requests without a session cookie or token are not read at all (the guard answers 401).
  const upload = raw({
    type: 'application/octet-stream',
    limit: env.DOCUMENT_MAX_UPLOAD_MB * 1024 * 1024,
  });
  app.use(`/${API_PREFIX}/documents`, (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' || !(req.headers.authorization || req.headers.cookie)) return next();
    upload(req, res, (err?: unknown) => {
      if (!err) return next();
      const tooBig = (err as { type?: string }).type === 'entity.too.large';
      res.status(tooBig ? 413 : 400).json({
        statusCode: tooBig ? 413 : 400,
        code: tooBig ? 'FILE_TOO_BIG' : 'FILE_REFUSED',
        message: tooBig
          ? `The file is larger than this server accepts (${env.DOCUMENT_MAX_UPLOAD_MB} MB).`
          : 'The file could not be received. Try again.',
      });
    });
  });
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
