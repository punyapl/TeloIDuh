const REDACTED = '[REDACTED]';
const MAX_STRING_LENGTH = 4000;
const MAX_ARRAY_ITEMS = 50;
const MAX_DEPTH = 8;

const SENSITIVE_KEYS = new Set([
  'authorization',
  'cookie',
  'setcookie',
  'token',
  'accesstoken',
  'refreshtoken',
  'password',
  'secret',
  'apikey',
  'xapikey',
  'phone',
  'phonenumber',
  'telephone',
  'tel',
  'mobile',
  'snils',
  'lastname',
  'firstname',
  'middlename',
  'fullname',
  'fio',
  'birthday',
  'birthdate',
  'dob',
  'email',
  'client',
  'patient',
]);

const SAFE_STRING_KEYS = new Set(['status', 'type', 'code']);
const PHONE_PATTERN = /(?<!\d)(?:\+?7|8)[\s()\-]*\d{3}[\s()\-]*\d{3}[\s()\-]*\d{2}[\s()\-]*\d{2}(?!\d)/g;
const DIGITS_PATTERN = /\b\d{10,11}\b/g;
const EMAIL_PATTERN = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;

function normalizeKey(key) {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isSensitiveKey(key) {
  return typeof key === 'string' && SENSITIVE_KEYS.has(normalizeKey(key));
}

function redactText(value) {
  const redacted = value
    .replace(PHONE_PATTERN, '[REDACTED_PHONE]')
    .replace(DIGITS_PATTERN, '[REDACTED_PHONE]')
    .replace(EMAIL_PATTERN, '[REDACTED_EMAIL]')
    .replace(BEARER_PATTERN, '[REDACTED_TOKEN]');
  return redacted.length > MAX_STRING_LENGTH
    ? `${redacted.slice(0, MAX_STRING_LENGTH)}…[truncated]`
    : redacted;
}

/**
 * Готовит значение для консольного лога. Ключи с токенами и данными пациента
 * заменяются полностью; для чувствительных путей можно также запретить любые
 * свободные строки, оставив только безопасные машинные коды.
 */
export function sanitizeForLog(
  value,
  { redactFreeText = false, seen = new WeakSet(), depth = 0 } = {},
) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return redactFreeText ? REDACTED : redactText(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object') return String(value);
  if (value instanceof Error) {
    return errorToLog(value, { redactFreeText });
  }
  if (depth >= MAX_DEPTH) return '[MAX_DEPTH]';
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);

  if (Array.isArray(value)) {
    const result = value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) =>
        sanitizeForLog(item, { redactFreeText, seen, depth: depth + 1 }),
      );
    if (value.length > MAX_ARRAY_ITEMS) {
      result.push(`[ещё ${value.length - MAX_ARRAY_ITEMS} элементов]`);
    }
    return result;
  }

  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (isSensitiveKey(key)) {
      result[key] = REDACTED;
    } else if (redactFreeText && typeof item === 'string') {
      result[key] = SAFE_STRING_KEYS.has(key.toLowerCase())
        ? redactText(item)
        : REDACTED;
    } else {
      result[key] = sanitizeForLog(item, {
        redactFreeText,
        seen,
        depth: depth + 1,
      });
    }
  }
  return result;
}

export function errorToLog(
  error,
  { redactFreeText = false, includeStack = false } = {},
) {
  if (!(error instanceof Error)) {
    return sanitizeForLog(error, { redactFreeText });
  }

  const result = {
    name: error.name,
    message: redactFreeText ? REDACTED : redactText(error.message),
  };
  if (typeof error.code === 'string' || typeof error.code === 'number') {
    result.code = error.code;
  }
  if (Number.isInteger(error.httpStatus)) {
    result.httpStatus = error.httpStatus;
  }
  if (error.diagnostic !== undefined) {
    result.diagnostic = sanitizeForLog(error.diagnostic, { redactFreeText });
  }
  if (error.cause instanceof Error) {
    result.cause = errorToLog(error.cause, { redactFreeText });
  }
  if (includeStack && typeof error.stack === 'string') {
    result.stack = redactText(error.stack);
  }
  return result;
}

export function sanitizeUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl === '') return '/';
  try {
    const url = new URL(rawUrl, 'http://localhost');
    const query = [];
    for (const [key, value] of url.searchParams) {
      const safeValue = isSensitiveKey(key)
        ? 'REDACTED'
        : encodeURIComponent(redactText(value));
      query.push(`${encodeURIComponent(key)}=${safeValue}`);
    }
    return `${url.pathname}${query.length > 0 ? `?${query.join('&')}` : ''}`;
  } catch {
    const pathname = rawUrl.split('?')[0];
    return rawUrl.includes('?') ? `${pathname}?[invalid-query]` : pathname;
  }
}

function writeLog(logger, level, args) {
  const write = logger?.[level];
  if (typeof write !== 'function') return;
  try {
    write.apply(logger, args);
  } catch {
    // Ошибка вывода лога не должна ломать обработку HTTP-запроса.
  }
}

/**
 * Логирует каждый входящий запрос и итог ответа в реальном времени.
 * Для ответов 4xx/5xx дополнительно печатаются безопасное тело и причина.
 */
export function createRequestLogger({ logger = console, now = () => new Date() } = {}) {
  for (const level of ['info', 'warn', 'error']) {
    if (!logger || typeof logger[level] !== 'function') {
      throw new TypeError(`RequestLogger: logger.${level} должен быть функцией`);
    }
  }

  return function requestLogger(req, res, next) {
    const startedAt = process.hrtime.bigint();
    const method = req.method;
    const safeUrl = sanitizeUrl(req.originalUrl || req.url || '');
    const startedTimestamp = now().toISOString();

    writeLog(logger, 'info', [`[${startedTimestamp}] [HTTP] --> ${method} ${safeUrl}`]);

    let responseCaptured = false;
    let responseBody;
    const originalJson = res.json;
    res.json = function captureJson(body) {
      responseCaptured = true;
      responseBody = body;
      return originalJson.call(this, body);
    };

    const durationMs = () =>
      (Number(process.hrtime.bigint() - startedAt) / 1_000_000).toFixed(1);
    let finished = false;

    res.once('finish', () => {
      finished = true;
      const status = res.statusCode;
      const timestamp = now().toISOString();
      const line = `[${timestamp}] [HTTP] <-- ${status} ${method} ${safeUrl} ${durationMs()} ms`;

      if (status >= 400) {
        const level = status >= 500 ? 'error' : 'warn';
        writeLog(logger, level, [line]);
        writeLog(logger, level, [
          `[${timestamp}] [HTTP] response:`,
          responseCaptured
            ? sanitizeForLog(responseBody)
            : '[тело ответа не захвачено]',
        ]);
        const cause =
          res.locals?.errorCause ??
          (responseCaptured && responseBody?.error !== undefined
            ? responseBody.error
            : `HTTP ${status}`);
        writeLog(logger, level, [
          `[${timestamp}] [HTTP] cause:`,
          errorToLog(cause, { includeStack: status >= 500 }),
        ]);
      } else {
        writeLog(logger, 'info', [line]);
      }
    });

    res.once('close', () => {
      if (finished) return;
      const timestamp = now().toISOString();
      writeLog(logger, 'error', [
        `[${timestamp}] [HTTP] <-- ${res.statusCode} ${method} ${safeUrl} aborted ${durationMs()} ms`,
      ]);
    });

    next();
  };
}

export function isPatientDataMisPath(pathname) {
  return pathname === '/searchPatient' || pathname === '/create';
}

export { REDACTED };
