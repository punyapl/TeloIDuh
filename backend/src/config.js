export class ConfigError extends Error {
  constructor(variableName) {
    super(`Некорректная или отсутствующая переменная окружения: ${variableName}`);
    this.name = 'ConfigError';
  }
}

export const DEFAULT_SPECIALISTS_EVENT_CACHE_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_SPECIALISTS_EVENT_CACHE_MAX_ENTRIES = 100;

function readString(env, name) {
  if (env === null || env === undefined) return '';
  const value = env[name];
  return typeof value === 'string' ? value.trim() : '';
}

function readRequired(env, name) {
  const value = readString(env, name);
  if (!value) throw new ConfigError(name);
  return value;
}

function readOptional(env, name) {
  const value = readString(env, name);
  return value || null;
}

function normalizeHttpUrl(rawValue, name, { originOnly = false } = {}) {
  let url;
  try {
    url = new URL(rawValue);
  } catch {
    throw new ConfigError(name);
  }

  const validProtocol = url.protocol === 'http:' || url.protocol === 'https:';
  if (
    !validProtocol ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new ConfigError(name);
  }

  if (originOnly) {
    if (url.pathname !== '/' && rawValue !== url.origin) {
      throw new ConfigError(name);
    }
    return url.origin;
  }

  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

function parsePort(rawValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return 3000;
  }

  const value = String(rawValue).trim();
  if (!/^\d+$/.test(value)) throw new ConfigError('PORT');

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError('PORT');
  }
  return port;
}

function readPositiveInteger(env, name, defaultValue) {
  const rawValue = readString(env, name);
  if (!rawValue) return defaultValue;
  if (!/^\d+$/.test(rawValue)) throw new ConfigError(name);

  const value = Number(rawValue);
  if (!Number.isSafeInteger(value) || value <= 0) throw new ConfigError(name);
  return value;
}

function parseOriginWhitelist(rawValue) {
  const entries = rawValue
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (entries.length === 0) throw new ConfigError('ORIGIN_WHITELIST');

  const origins = entries.map((entry) =>
    normalizeHttpUrl(entry, 'ORIGIN_WHITELIST', { originOnly: true }),
  );

  return Object.freeze([...new Set(origins)]);
}

/**
 * Читает и проверяет окружение. Секреты и значения переменных не попадают в ошибки.
 * STRAPI_URL необязателен; при его наличии обязательны STRAPI_API_TOKEN и
 * серверный доступ к Strapi. Без STRAPI_WEBHOOK_SECRET вебхук недоступен.
 */
export function loadConfig(env = process.env) {
  const misApiBaseUrl = normalizeHttpUrl(
    readRequired(env, 'MIS_API_BASE_URL'),
    'MIS_API_BASE_URL',
  );
  const misApiToken = readRequired(env, 'MIS_API_TOKEN');
  const originWhitelist = parseOriginWhitelist(
    readRequired(env, 'ORIGIN_WHITELIST'),
  );
  const strapiUrlValue = readOptional(env, 'STRAPI_URL');
  const strapiApiToken = readOptional(env, 'STRAPI_API_TOKEN');
  if (strapiUrlValue && !strapiApiToken) {
    throw new ConfigError('STRAPI_API_TOKEN');
  }

  return Object.freeze({
    port: parsePort(env?.PORT),
    host: readOptional(env, 'HOST') || '127.0.0.1',
    misApiBaseUrl,
    misApiToken,
    originWhitelist,
    strapiUrl: strapiUrlValue
      ? normalizeHttpUrl(strapiUrlValue, 'STRAPI_URL')
      : null,
    strapiApiToken,
    strapiWebhookSecret: readOptional(env, 'STRAPI_WEBHOOK_SECRET'),
    previewSecret: readOptional(env, 'PREVIEW_SECRET'),
    specialistsEventCacheTtlMs: readPositiveInteger(
      env,
      'SPECIALISTS_EVENT_CACHE_TTL_MS',
      DEFAULT_SPECIALISTS_EVENT_CACHE_TTL_MS,
    ),
    specialistsEventCacheMaxEntries: readPositiveInteger(
      env,
      'SPECIALISTS_EVENT_CACHE_MAX_ENTRIES',
      DEFAULT_SPECIALISTS_EVENT_CACHE_MAX_ENTRIES,
    ),
  });
}
