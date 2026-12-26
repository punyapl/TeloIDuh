import express from 'express';
import {
  OriginNotAllowedError,
  SENSITIVE_PATHS,
  createSecurity,
} from './security.js';
import { createRequestLogger } from './logging.js';
import { createAppointmentsRouter } from './routes/appointments.js';
import { createPreviewRouter } from './routes/preview.js';
import { createServicesRouter } from './routes/services.js';
import {
  createSpecialistsRouter,
  createStrapiWebhookAuth,
  createStrapiWebhookHandler,
} from './routes/specialists.js';

const DEFAULT_JSON_LIMIT = '32kb';

const ROUTE_NOT_FOUND = Object.freeze({
  status: 'error',
  error: { type: 'not_found', message: 'Route not found' },
});

export function createApp({
  config,
  cacheStore,
  rateLimits,
  bodyLimit = DEFAULT_JSON_LIMIT,
  specialistsService = null,
  specialistEventTypesService = null,
  appointmentsService = null,
  previewClient = null,
  logger = null,
} = {}) {
  if (!config || !Array.isArray(config.originWhitelist) || !cacheStore) {
    throw new TypeError('createApp: нужны config и cacheStore');
  }

  const app = express();
  app.disable('x-powered-by');
  // Backend доступен только через nginx на этом же хосте: доверяем его
  // X-Forwarded-For, но не заголовкам от внешних клиентов.
  app.set('trust proxy', 'loopback');
  if (logger) app.use(createRequestLogger({ logger }));

  const security = createSecurity({
    originWhitelist: config.originWhitelist,
    rateLimits,
  });

  app.use(security.generalLimiter);
  app.use(SENSITIVE_PATHS, security.sensitiveLimiter);
  app.use(security.corsMiddleware);
  // Секрет вебхука проверяется до разбора тела запроса.
  app.post(
    '/api/webhooks/strapi',
    createStrapiWebhookAuth({ secret: config.strapiWebhookSecret }),
  );
  app.use(
    express.json({
      limit: bodyLimit,
      strict: true,
      type: ['application/json', 'application/*+json'],
    }),
  );

  app.use(
    '/api',
    createServicesRouter({ cacheStore, specialistEventTypesService }),
  );
  app.use('/api', createSpecialistsRouter({ specialistsService }));
  app.use('/api', createAppointmentsRouter({ appointmentsService }));
  app.use(
    '/api/preview',
    createPreviewRouter({
      secret: config.previewSecret,
      previewClient,
    }),
  );
  // Это входящий вебхук Strapi, а не исходящий путь МИС.
  app.post(
    '/api/webhooks/strapi',
    createStrapiWebhookHandler({ specialistsService }),
  );

  app.use((req, res) => {
    res.locals.errorCause = {
      name: 'NotFoundError',
      code: 'not_found',
      message: 'Route not found',
    };
    res.status(404).json(ROUTE_NOT_FOUND);
  });

  // Сюда попадают только безопасные категории ошибок без текста от МИС или тела запроса.
  app.use((error, req, res, next) => {
    res.locals.errorCause = error;
    if (res.headersSent) {
      next(error);
      return;
    }

    if (error instanceof OriginNotAllowedError) {
      res.status(403).json({
        status: 'error',
        error: { type: 'origin_not_allowed', message: 'Origin not allowed' },
      });
      return;
    }

    if (error?.type === 'entity.too.large') {
      res.status(413).json({
        status: 'error',
        error: { type: 'payload_too_large', message: 'Request body is too large' },
      });
      return;
    }

    if (error?.type === 'entity.parse.failed') {
      res.status(400).json({
        status: 'error',
        error: { type: 'invalid_json', message: 'Invalid JSON body' },
      });
      return;
    }

    if (
      error?.type === 'charset.unsupported' ||
      error?.type === 'encoding.unsupported'
    ) {
      res.status(415).json({
        status: 'error',
        error: { type: 'unsupported_media', message: 'Unsupported request encoding' },
      });
      return;
    }

    if (
      typeof error?.status === 'number' &&
      error.status >= 400 &&
      error.status < 500
    ) {
      res.status(error.status).json({
        status: 'error',
        error: { type: 'bad_request', message: 'Bad request' },
      });
      return;
    }

    res.status(500).json({
      status: 'error',
      error: { type: 'internal_error', message: 'Internal server error' },
    });
  });

  return app;
}
