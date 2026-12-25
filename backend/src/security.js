import cors from 'cors';
import { rateLimit } from 'express-rate-limit';

const MIS_ALLOWED_REQUESTS = new Map([
  [
    'GET',
    Object.freeze(['/eventTypeList', '/specialists', '/schedule', '/searchPatient']),
  ],
  ['POST', Object.freeze(['/create'])],
]);

export const SENSITIVE_PATHS = Object.freeze([
  '/api/create',
  '/api/patient/lookup',
  '/api/webhooks/strapi',
  '/api/preview/session',
  '/api/preview/specialists',
  '/api/preview/news-articles',
  '/api/preview/promotions',
  '/api/preview/vacancies',
]);

export const DEFAULT_RATE_LIMITS = Object.freeze({
  general: Object.freeze({ windowMs: 60_000, limit: 120 }),
  sensitive: Object.freeze({ windowMs: 60_000, limit: 10 }),
});

export class MisPathNotAllowedError extends Error {
  constructor() {
    super('MIS request is not allowed');
    this.name = 'MisPathNotAllowedError';
    this.code = 'mis_path_not_allowed';
  }
}

export class OriginNotAllowedError extends Error {
  constructor() {
    super('Origin is not allowed');
    this.name = 'OriginNotAllowedError';
  }
}

function resolveAllowedMisRequest(method, rawPath) {
  if (typeof method !== 'string' || typeof rawPath !== 'string') return null;

  const normalizedMethod = method.toUpperCase();
  const allowedPaths = MIS_ALLOWED_REQUESTS.get(normalizedMethod);
  if (!allowedPaths) return null;
  if (
    !rawPath.startsWith('/') ||
    rawPath.includes('\\') ||
    rawPath.includes('\u0000')
  ) {
    return null;
  }

  let url;
  try {
    url = new URL(rawPath, 'https://mis-allowlist.invalid');
  } catch {
    return null;
  }

  if (
    url.origin !== 'https://mis-allowlist.invalid' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== rawPath ||
    !allowedPaths.includes(url.pathname)
  ) {
    return null;
  }

  return { method: normalizedMethod, path: url.pathname };
}

export function isAllowedMisRequest(method, path) {
  return resolveAllowedMisRequest(method, path) !== null;
}

export function assertAllowedMisRequest(method, path) {
  const normalized = resolveAllowedMisRequest(method, path);
  if (!normalized) throw new MisPathNotAllowedError();
  return normalized;
}

export function createCorsMiddleware(originWhitelist) {
  if (!Array.isArray(originWhitelist) || originWhitelist.length === 0) {
    throw new TypeError('CORS: нужен непустой ORIGIN_WHITELIST');
  }
  const allowedOrigins = new Set(originWhitelist);

  return cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new OriginNotAllowedError());
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Preview-Secret'],
    maxAge: 600,
  });
}

export function createRateLimiter({ windowMs, limit }) {
  if (
    !Number.isInteger(windowMs) ||
    windowMs <= 0 ||
    !Number.isInteger(limit) ||
    limit <= 0
  ) {
    throw new TypeError('Rate limit: windowMs и limit должны быть положительными целыми');
  }

  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler(req, res, next, options) {
      res.status(options.statusCode).json({
        status: 'error',
        error: {
          type: 'rate_limited',
          message: 'Too many requests',
        },
      });
    },
  });
}

export function createSecurity({ originWhitelist, rateLimits = {} }) {
  return {
    corsMiddleware: createCorsMiddleware(originWhitelist),
    generalLimiter: createRateLimiter({
      ...DEFAULT_RATE_LIMITS.general,
      ...rateLimits.general,
    }),
    sensitiveLimiter: createRateLimiter({
      ...DEFAULT_RATE_LIMITS.sensitive,
      ...rateLimits.sensitive,
    }),
  };
}
