import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';

export const PREVIEW_DISABLED = Object.freeze({
  status: 'error',
  error: {
    type: 'preview_unavailable',
    message: 'Preview is not available',
  },
});

const INVALID_PREVIEW_SECRET = Object.freeze({
  status: 'error',
  error: {
    type: 'invalid_preview_secret',
    message: 'Invalid preview secret',
  },
});

const INVALID_PREVIEW_QUERY = Object.freeze({
  status: 'error',
  error: {
    type: 'invalid_preview_query',
    message: 'Invalid preview query',
  },
});

const PREVIEW_UPSTREAM_UNAVAILABLE = Object.freeze({
  status: 'error',
  error: {
    type: 'preview_upstream_unavailable',
    message: 'Preview source is unavailable',
  },
});

const PREVIEW_QUERY_KEYS = new Set(['limit', 'offset', 'search', 'slug', 'misId']);
const PREVIEW_CONTENT_TYPES = Object.freeze(['news-articles', 'promotions', 'vacancies']);

function singleQueryValue(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.length === 1 && typeof value[0] === 'string') {
    return value[0];
  }
  return null;
}

function parseInteger(value, { min, max }) {
  const raw = singleQueryValue(value);
  if (raw === null || !/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

function parseOptionalText(value, maxLength) {
  if (value === undefined) return undefined;
  const raw = singleQueryValue(value)?.trim();
  if (!raw || raw.length > maxLength || /[\u0000-\u001F\u007F]/.test(raw)) {
    return null;
  }
  return raw;
}

/**
 * Принимает только параметры, необходимые текущему предпросмотру.
 * Статус draft и populate задаёт только сервер в StrapiClient.
 */
export function parsePreviewSpecialistsQuery(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return null;
  }
  if (Object.keys(input).some((key) => !PREVIEW_QUERY_KEYS.has(key))) return null;

  const limit = input.limit === undefined ? 20 : parseInteger(input.limit, { min: 1, max: 100 });
  const offset = input.offset === undefined ? 0 : parseInteger(input.offset, { min: 0, max: 1_000_000 });
  if (limit === null || offset === null) return null;

  const search = parseOptionalText(input.search, 100);
  const slug = parseOptionalText(input.slug, 200);
  const misId = parseOptionalText(input.misId, 100);
  if (search === null || slug === null || misId === null) return null;

  return {
    limit,
    offset,
    ...(search !== undefined && { search }),
    ...(slug !== undefined && { slug }),
    ...(misId !== undefined && { misId }),
  };
}

export function parsePreviewDocumentQuery(input) {
  if (
    input === null ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => key !== 'slug')
  ) {
    return null;
  }
  const slug = parseOptionalText(input.slug, 200);
  return typeof slug === 'string' ? { slug } : null;
}

export function isValidPreviewSecret(headers, expectedSecret) {
  if (typeof expectedSecret !== 'string' || expectedSecret.trim() === '') {
    return false;
  }
  const provided = headers?.['x-preview-secret'];
  if (typeof provided !== 'string' || provided.trim() === '') return false;

  const expectedDigest = createHash('sha256').update(expectedSecret, 'utf8').digest();
  const providedDigest = createHash('sha256').update(provided.trim(), 'utf8').digest();
  return timingSafeEqual(expectedDigest, providedDigest);
}

export function createPreviewAuth({ secret } = {}) {
  return function previewAuth(req, res, next) {
    if (typeof secret !== 'string' || secret.trim() === '') {
      res.status(503).json(PREVIEW_DISABLED);
      return;
    }
    if (!isValidPreviewSecret(req.headers, secret)) {
      res.status(401).json(INVALID_PREVIEW_SECRET);
      return;
    }
    next();
  };
}

export function createPreviewRouter({ secret, previewClient = null } = {}) {
  const router = Router();
  const previewAuth = createPreviewAuth({ secret });

  router.use(previewAuth);

  router.get('/session', (req, res) => {
    res.json({ status: 'success', data: { preview: true } });
  });

  router.get('/specialists', async (req, res) => {
    if (!previewClient || typeof previewClient.fetchPreviewSpecialists !== 'function') {
      res.status(503).json(PREVIEW_DISABLED);
      return;
    }

    const query = parsePreviewSpecialistsQuery(req.query);
    if (!query) {
      res.status(400).json(INVALID_PREVIEW_QUERY);
      return;
    }

    try {
      const payload = await previewClient.fetchPreviewSpecialists(query);
      res.json(payload);
    } catch (error) {
      res.locals.errorCause = error;
      res.status(502).json(PREVIEW_UPSTREAM_UNAVAILABLE);
    }
  });

  for (const contentType of PREVIEW_CONTENT_TYPES) {
    router.get(`/${contentType}`, async (req, res) => {
      if (
        !previewClient ||
        typeof previewClient.fetchPreviewDocument !== 'function'
      ) {
        res.status(503).json(PREVIEW_DISABLED);
        return;
      }

      const query = parsePreviewDocumentQuery(req.query);
      if (!query) {
        res.status(400).json(INVALID_PREVIEW_QUERY);
        return;
      }

      try {
        const payload = await previewClient.fetchPreviewDocument(
          contentType,
          query.slug,
        );
        res.json(payload);
      } catch (error) {
        res.locals.errorCause = error;
        res.status(502).json(PREVIEW_UPSTREAM_UNAVAILABLE);
      }
    });
  }

  return router;
}
