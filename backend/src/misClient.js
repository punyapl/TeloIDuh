import { assertAllowedMisRequest } from './security.js';
import {
  isPatientDataMisPath,
  sanitizeForLog,
  errorToLog,
} from './logging.js';

const MAX_EVENT_TYPE_PAGES = 1000;
const EVENT_TYPE_PAGE_SIZE = 500;
const MAX_SPECIALIST_PAGES = 1000;

export class MisError extends Error {
  constructor(code, { httpStatus = null } = {}) {
    super('MIS request failed');
    this.name = 'MisError';
    this.code = code;
    if (Number.isInteger(httpStatus)) this.httpStatus = httpStatus;
  }
}

function defaultSleep(delayMs) {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function appendQuery(url, query) {
  if (query === undefined || query === null) return;
  if (typeof query !== 'object' || Array.isArray(query)) {
    throw new MisError('mis_invalid_request');
  }

  for (const [key, rawValue] of Object.entries(query)) {
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    for (const value of values) {
      if (value === undefined || value === null) continue;
      if (!['string', 'number', 'boolean'].includes(typeof value)) {
        throw new MisError('mis_invalid_request');
      }
      url.searchParams.append(key, String(value));
    }
  }
}

export class MisClient {
  #baseUrl;
  #token;
  #timeoutMs;
  #fetchImpl;
  #pageDelayMs;
  #sleep;
  #logger;

  constructor({
    baseUrl,
    token,
    timeoutMs = 10_000,
    fetchImpl = globalThis.fetch,
    pageDelayMs = 100,
    sleep = defaultSleep,
    logger = null,
  }) {
    if (typeof baseUrl !== 'string' || baseUrl.trim() === '') {
      throw new TypeError('MisClient: не задан baseUrl');
    }
    if (typeof token !== 'string' || token.trim() === '') {
      throw new TypeError('MisClient: не задан token');
    }
    if (
      typeof timeoutMs !== 'number' ||
      !Number.isFinite(timeoutMs) ||
      timeoutMs <= 0
    ) {
      throw new TypeError('MisClient: timeoutMs должен быть положительным числом');
    }
    if (typeof fetchImpl !== 'function') {
      throw new TypeError('MisClient: fetchImpl должен быть функцией');
    }
    if (
      typeof pageDelayMs !== 'number' ||
      !Number.isFinite(pageDelayMs) ||
      pageDelayMs < 0
    ) {
      throw new TypeError('MisClient: pageDelayMs должен быть неотрицательным числом');
    }
    if (logger !== null && typeof logger?.error !== 'function') {
      throw new TypeError('MisClient: logger.error должен быть функцией');
    }

    this.#baseUrl = baseUrl;
    this.#token = token;
    this.#timeoutMs = timeoutMs;
    this.#fetchImpl = fetchImpl;
    this.#pageDelayMs = pageDelayMs;
    this.#sleep = sleep;
    this.#logger = logger;
  }

  #logFailure({
    method,
    path,
    code,
    query,
    status = null,
    responseBody,
    hasResponseBody = false,
    cause = null,
  }) {
    if (!this.#logger) return;
    const timestamp = new Date().toISOString();
    const redactFreeText = isPatientDataMisPath(path);
    const statusLabel = Number.isInteger(status) ? String(status) : 'нет ответа';
    this.#logger.error(
      `[${timestamp}] [MIS] ${method} ${path} -> ${statusLabel} (${code})`,
    );
    if (query !== undefined) {
      this.#logger.error(
        `[${timestamp}] [MIS] query:`,
        sanitizeForLog(query, { redactFreeText }),
      );
    }
    if (hasResponseBody) {
      this.#logger.error(
        `[${timestamp}] [MIS] response:`,
        sanitizeForLog(responseBody, { redactFreeText }),
      );
    } else {
      this.#logger.error(`[${timestamp}] [MIS] response: [нет ответа от МИС]`);
    }
    if (cause) {
      this.#logger.error(
        `[${timestamp}] [MIS] cause:`,
        errorToLog(cause, { redactFreeText }),
      );
    }
  }

  /**
   * Единственная точка исходящего запроса. Метод, путь и query проходят
   * локальную проверку; входящие заголовки и тело запроса сюда не передаются.
   */
  async request(method, path, { query, body } = {}) {
    const allowed = assertAllowedMisRequest(method, path);
    const url = new URL(this.#baseUrl);
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/${allowed.path.slice(1)}`;
    appendQuery(url, query);

    const headers = {
      Authorization: `Bearer ${this.#token}`,
      Accept: 'application/json',
    };
    const init = {
      method: allowed.method,
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(this.#timeoutMs),
    };

    if (body !== undefined) {
      try {
        init.body = JSON.stringify(body);
      } catch {
        throw new MisError('mis_invalid_request');
      }
      if (typeof init.body !== 'string') {
        throw new MisError('mis_invalid_request');
      }
      headers['Content-Type'] = 'application/json';
    }

    let response;
    try {
      response = await this.#fetchImpl(url, init);
    } catch (error) {
      const code =
        error?.name === 'TimeoutError' || error?.name === 'AbortError'
          ? 'mis_timeout'
          : 'mis_unavailable';
      this.#logFailure({
        method: allowed.method,
        path: allowed.path,
        code,
        query,
        cause: error,
      });
      throw new MisError(code);
    }

    if (!response || typeof response.ok !== 'boolean') {
      const cause = new Error('MIS fetch implementation returned an invalid response');
      this.#logFailure({
        method: allowed.method,
        path: allowed.path,
        code: 'mis_invalid_response',
        query,
        cause,
      });
      throw new MisError('mis_invalid_response');
    }

    let rawBody;
    try {
      rawBody = await response.text();
    } catch (error) {
      const code =
        error?.name === 'TimeoutError' || error?.name === 'AbortError'
          ? 'mis_timeout'
          : 'mis_invalid_response';
      this.#logFailure({
        method: allowed.method,
        path: allowed.path,
        code,
        query,
        status: response.status,
        cause: error,
      });
      throw new MisError(code, { httpStatus: response.status });
    }

    let loggedBody = rawBody;
    try {
      loggedBody = JSON.parse(rawBody);
    } catch {
      // Для лога оставляем исходный текст, если ответ не JSON.
    }

    if (!response.ok) {
      const upstreamError = new Error(`MIS returned HTTP ${response.status}`);
      this.#logFailure({
        method: allowed.method,
        path: allowed.path,
        code: 'mis_upstream_error',
        query,
        status: response.status,
        responseBody: loggedBody,
        hasResponseBody: true,
        cause: upstreamError,
      });
      throw new MisError('mis_upstream_error', { httpStatus: response.status });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
      if (
        payload === null ||
        typeof payload !== 'object' ||
        Array.isArray(payload)
      ) {
        const cause = new Error('MIS response must be a JSON object');
        this.#logFailure({
          method: allowed.method,
          path: allowed.path,
          code: 'mis_invalid_response',
          query,
          status: response.status,
          responseBody: payload,
          hasResponseBody: true,
          cause,
        });
        throw new MisError('mis_invalid_response', { httpStatus: response.status });
      }
      return payload;
    } catch (error) {
      if (error instanceof MisError) throw error;
      const code =
        error?.name === 'TimeoutError' || error?.name === 'AbortError'
          ? 'mis_timeout'
          : 'mis_invalid_response';
      const cause =
        error instanceof Error ? error : new Error('MIS response is not valid JSON');
      this.#logFailure({
        method: allowed.method,
        path: allowed.path,
        code,
        query,
        status: response.status,
        responseBody: loggedBody,
        hasResponseBody: true,
        cause,
      });
      throw new MisError(code, { httpStatus: response.status });
    }
  }

  /**
   * Загружает все страницы справочника по документированной в референсе
   * оболочке data.list + data.meta.hasMore. Возвращает исходные записи МИС.
   */
  async fetchEventTypes({ specialist } = {}) {
    let specialistQuery;
    if (specialist !== undefined && specialist !== null) {
      if (!['string', 'number'].includes(typeof specialist)) {
        throw new MisError('mis_invalid_request');
      }
      const raw = String(specialist).trim();
      const value = Number(raw);
      if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(value)) {
        throw new MisError('mis_invalid_request');
      }
      specialistQuery = value;
    }

    const allEventTypes = [];

    for (let page = 1; page <= MAX_EVENT_TYPE_PAGES; page += 1) {
      const query = { limit: EVENT_TYPE_PAGE_SIZE, page };
      if (specialistQuery !== undefined) query.specialist = specialistQuery;
      const payload = await this.request('GET', '/eventTypeList', {
        query,
      });
      const data = payload?.data;

      if (!Array.isArray(data?.list) || typeof data?.meta?.hasMore !== 'boolean') {
        throw new MisError('mis_invalid_response');
      }
      if (
        !data.list.every(
          (item) => item !== null && typeof item === 'object' && !Array.isArray(item),
        )
      ) {
        throw new MisError('mis_invalid_response');
      }

      allEventTypes.push(...data.list);
      if (!data.meta.hasMore) return allEventTypes;
      if (page < MAX_EVENT_TYPE_PAGES && this.#pageDelayMs > 0) {
        await this.#sleep(this.#pageDelayMs);
      }
    }

    throw new MisError('mis_invalid_response');
  }

  /**
   * Загружает специалистов МИС. Для глобального кеша запрос идёт без
   * event_type, для списка по услуге — с документированным event_type.
   * Если МИС сообщает о следующих страницах, они запрашиваются по порядку.
   */
  async fetchSpecialists({ eventType } = {}) {
    if (
      eventType !== undefined &&
      eventType !== null &&
      !['string', 'number'].includes(typeof eventType)
    ) {
      throw new MisError('mis_invalid_request');
    }

    const allSpecialists = [];

    for (let page = 1; page <= MAX_SPECIALIST_PAGES; page += 1) {
      const query = {};
      if (eventType !== undefined && eventType !== null) {
        query.event_type = eventType;
      }
      if (page > 1) query.page = page;

      const payload = await this.request('GET', '/specialists', {
        query: Object.keys(query).length > 0 ? query : undefined,
      });
      const data = payload?.data;

      if (
        !Array.isArray(data?.list) ||
        !data.list.every(
          (item) => item !== null && typeof item === 'object' && !Array.isArray(item),
        )
      ) {
        throw new MisError('mis_invalid_response');
      }

      allSpecialists.push(...data.list);

      if (data.meta === undefined) return allSpecialists;
      if (
        data.meta === null ||
        typeof data.meta !== 'object' ||
        Array.isArray(data.meta)
      ) {
        throw new MisError('mis_invalid_response');
      }

      let hasMore = false;
      if (typeof data.meta.hasMore === 'boolean') {
        hasMore = data.meta.hasMore;
      } else if (Number.isInteger(data.meta.pageCount)) {
        hasMore = page < data.meta.pageCount;
      } else if (
        typeof data.meta.total === 'number' &&
        Number.isFinite(data.meta.total)
      ) {
        hasMore = allSpecialists.length < data.meta.total;
      }

      if (!hasMore) return allSpecialists;
      if (page < MAX_SPECIALIST_PAGES && this.#pageDelayMs > 0) {
        await this.#sleep(this.#pageDelayMs);
      }
    }

    throw new MisError('mis_invalid_response');
  }
}
