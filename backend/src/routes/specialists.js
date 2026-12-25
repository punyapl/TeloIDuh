import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import {
  SpecialistMisUnavailableError,
  SpecialistsCacheUnavailableError,
} from '../specialistService.js';
import { filterSpecialists } from '../specialists.js';

export const STRAPI_WEBHOOK_EVENTS = Object.freeze([
  'entry.publish',
  'entry.unpublish',
  'entry.delete',
]);

const WEBHOOK_EVENT_SET = new Set(STRAPI_WEBHOOK_EVENTS);

const CACHE_UNAVAILABLE = Object.freeze({
  status: 'error',
  error: {
    type: 'cache_unavailable',
    message: 'Cached data is not available',
  },
});

const MIS_UNAVAILABLE = Object.freeze({
  status: 'error',
  error: {
    type: 'mis_unavailable',
    message: 'MIS is unavailable',
  },
});

const INVALID_EVENT_TYPE = Object.freeze({
  status: 'error',
  error: {
    type: 'invalid_event_type',
    message: 'Invalid event_type',
  },
});

const SPECIALIST_NOT_FOUND = Object.freeze({
  status: 'error',
  error: {
    type: 'not_found',
    message: 'Specialist not found',
  },
});

const INVALID_WEBHOOK_SECRET = Object.freeze({
  status: 'error',
  error: {
    type: 'invalid_webhook_secret',
    message: 'Invalid webhook secret',
  },
});

const WEBHOOK_NOT_AVAILABLE = Object.freeze({
  status: 'error',
  error: {
    type: 'webhook_unavailable',
    message: 'Webhook is not available',
  },
});

const WEBHOOK_REFRESH_FAILED = Object.freeze({
  status: 'error',
  error: {
    type: 'refresh_failed',
    message: 'Strapi cache refresh failed',
  },
});

function singleQueryValue(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return '';
}

function parseEventTypeId(rawValue) {
  const raw = singleQueryValue(rawValue).trim();
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

function handleSpecialistsError(error, res, next) {
  res.locals.errorCause = error;
  if (error instanceof SpecialistsCacheUnavailableError) {
    res.status(503).json(CACHE_UNAVAILABLE);
    return;
  }
  if (error instanceof SpecialistMisUnavailableError) {
    res.status(502).json(MIS_UNAVAILABLE);
    return;
  }
  next(error);
}

export function createSpecialistsRouter({ specialistsService } = {}) {
  const router = Router();

  router.get('/specialists', async (req, res, next) => {
    if (!specialistsService) {
      res.status(503).json(CACHE_UNAVAILABLE);
      return;
    }

    try {
      let list;
      if (Object.prototype.hasOwnProperty.call(req.query, 'event_type')) {
        const eventType = parseEventTypeId(req.query.event_type);
        if (eventType === null) {
          res.status(400).json(INVALID_EVENT_TYPE);
          return;
        }
        list = await specialistsService.getSpecialistsForEventType(eventType);
      } else {
        list = await specialistsService.getGlobalSpecialists();
      }

      res.json({
        status: 'success',
        data: filterSpecialists(list, req.query),
      });
    } catch (error) {
      handleSpecialistsError(error, res, next);
    }
  });

  router.get('/specialists/:id', async (req, res, next) => {
    if (!specialistsService) {
      res.status(503).json(CACHE_UNAVAILABLE);
      return;
    }

    try {
      const specialist = await specialistsService.getSpecialistById(req.params.id);
      if (!specialist) {
        res.status(404).json(SPECIALIST_NOT_FOUND);
        return;
      }
      res.json({ status: 'success', data: specialist });
    } catch (error) {
      handleSpecialistsError(error, res, next);
    }
  });

  return router;
}

function headerValue(headers, name) {
  const value = headers?.[name];
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0].trim();
  return '';
}

function providedWebhookSecret(headers) {
  for (const name of ['x-webhook-secret', 'x-strapi-webhook-secret']) {
    const value = headerValue(headers, name);
    if (value) return value;
  }

  const authorization = headerValue(headers, 'authorization');
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  return match ? match[1].trim() : '';
}

export function isValidStrapiWebhookSecret(headers, expectedSecret) {
  if (
    typeof expectedSecret !== 'string' ||
    expectedSecret.trim() === ''
  ) {
    return false;
  }
  const provided = providedWebhookSecret(headers);
  if (!provided) return false;

  const expectedDigest = createHash('sha256').update(expectedSecret, 'utf8').digest();
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  return timingSafeEqual(expectedDigest, providedDigest);
}

/**
 * Проверка секрета регистрируется до express.json(), чтобы неверный
 * запрос не доходил до разбора тела и тем более до обновления кеша.
 */
export function createStrapiWebhookAuth({ secret } = {}) {
  return function strapiWebhookAuth(req, res, next) {
    if (!isValidStrapiWebhookSecret(req.headers, secret)) {
      res.status(401).json(INVALID_WEBHOOK_SECRET);
      return;
    }
    next();
  };
}

export function createStrapiWebhookHandler({ specialistsService } = {}) {
  return async function strapiWebhookHandler(req, res) {
    const event =
      req.body !== null &&
      typeof req.body === 'object' &&
      !Array.isArray(req.body)
        ? req.body.event
        : undefined;

    if (typeof event !== 'string' || !WEBHOOK_EVENT_SET.has(event)) {
      res.json({ status: 'success', data: { processed: false } });
      return;
    }

    if (
      !specialistsService ||
      typeof specialistsService.refreshStrapi !== 'function'
    ) {
      res.status(503).json(WEBHOOK_NOT_AVAILABLE);
      return;
    }

    try {
      await specialistsService.refreshStrapi();
      res.json({ status: 'success', data: { processed: true } });
    } catch (error) {
      res.locals.errorCause = error;
      res.status(502).json(WEBHOOK_REFRESH_FAILED);
    }
  };
}
