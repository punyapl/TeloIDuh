const MAX_SPECIALIST_PAGES = 1000;
const DEFAULT_PAGE_SIZE = 100;
const PREVIEW_CONTENT_TYPES = new Set(['news-articles', 'promotions', 'vacancies']);

export class StrapiError extends Error {
  constructor(code) {
    super('Strapi request failed');
    this.name = 'StrapiError';
    this.code = code;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Серверный клиент чтения опубликованных и preview-черновиков Strapi.
 * Наружу отдаёт только исходные записи API; токен в ответы не попадает.
 */
export class StrapiClient {
  #baseUrl;
  #token;
  #timeoutMs;
  #fetchImpl;
  #pageSize;

  constructor({
    baseUrl,
    token = null,
    timeoutMs = 10_000,
    fetchImpl = globalThis.fetch,
    pageSize = DEFAULT_PAGE_SIZE,
  } = {}) {
    if (typeof baseUrl !== 'string' || baseUrl.trim() === '') {
      throw new TypeError('StrapiClient: не задан baseUrl');
    }
    if (typeof fetchImpl !== 'function') {
      throw new TypeError('StrapiClient: fetchImpl должен быть функцией');
    }
    if (
      typeof timeoutMs !== 'number' ||
      !Number.isFinite(timeoutMs) ||
      timeoutMs <= 0
    ) {
      throw new TypeError('StrapiClient: timeoutMs должен быть положительным числом');
    }
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      throw new TypeError('StrapiClient: pageSize должен быть целым от 1 до 100');
    }
    if (token !== null && token !== undefined && typeof token !== 'string') {
      throw new TypeError('StrapiClient: token должен быть строкой или null');
    }

    this.#baseUrl = baseUrl.trim().replace(/\/+$/, '');
    this.#token = typeof token === 'string' && token.trim() !== '' ? token.trim() : null;
    this.#timeoutMs = timeoutMs;
    this.#fetchImpl = fetchImpl;
    this.#pageSize = pageSize;
  }

  #buildUrl(page) {
    const url = new URL(`${this.#baseUrl}/api/specialists`);
    url.searchParams.set('status', 'published');
    for (const [index, relation] of [
      'photo',
      'specialties',
      'documents',
      'accreditations',
    ].entries()) {
      url.searchParams.set(`populate[${index}]`, relation);
    }
    url.searchParams.set('pagination[page]', String(page));
    url.searchParams.set('pagination[pageSize]', String(this.#pageSize));
    return url;
  }

  #buildPreviewUrl({ limit, offset, search, slug, misId }) {
    const url = new URL(`${this.#baseUrl}/api/specialists`);
    url.searchParams.set('status', 'draft');
    for (const [index, relation] of [
      'photo',
      'specialties',
      'documents',
      'accreditations',
    ].entries()) {
      url.searchParams.set(`populate[${index}]`, relation);
    }
    url.searchParams.set('pagination[start]', String(offset));
    url.searchParams.set('pagination[limit]', String(limit));
    if (search) url.searchParams.set('filters[fullName][$containsi]', search);
    if (slug) url.searchParams.set('filters[slug][$eq]', slug);
    if (misId) url.searchParams.set('filters[misId][$eq]', misId);
    return url;
  }

  async #request(url) {
    const headers = { Accept: 'application/json' };
    if (this.#token) headers.Authorization = `Bearer ${this.#token}`;

    let response;
    try {
      response = await this.#fetchImpl(url, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new StrapiError('strapi_timeout');
      }
      throw new StrapiError('strapi_unavailable');
    }

    if (!response || typeof response.ok !== 'boolean') {
      throw new StrapiError('strapi_invalid_response');
    }
    if (!response.ok) {
      throw new StrapiError('strapi_upstream_error');
    }

    try {
      const payload = await response.json();
      if (
        !isPlainObject(payload) ||
        !Array.isArray(payload.data) ||
        !payload.data.every(isPlainObject)
      ) {
        throw new StrapiError('strapi_invalid_response');
      }
      return payload;
    } catch (error) {
      if (error instanceof StrapiError) throw error;
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new StrapiError('strapi_timeout');
      }
      throw new StrapiError('strapi_invalid_response');
    }
  }

  async #requestPage(page) {
    return this.#request(this.#buildUrl(page));
  }

  /**
   * Загружает все страницы опубликованных специалистов с нужными связями.
   */
  async fetchPublishedSpecialists() {
    const allSpecialists = [];

    for (let page = 1; page <= MAX_SPECIALIST_PAGES; page += 1) {
      const payload = await this.#requestPage(page);
      allSpecialists.push(...payload.data);

      const pagination = payload.meta?.pagination;
      if (
        isPlainObject(pagination) &&
        Number.isInteger(pagination.pageCount) &&
        pagination.pageCount > page
      ) {
        continue;
      }
      return allSpecialists;
    }

    throw new StrapiError('strapi_invalid_response');
  }

  /**
   * Черновики читаются только серверным токеном и только для защищённого
   * preview-маршрута. Набор фильтров и populate фиксирован здесь.
   */
  async fetchPreviewSpecialists({
    limit = 20,
    offset = 0,
    search,
    slug,
    misId,
  } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new TypeError('StrapiClient: limit должен быть целым от 1 до 100');
    }
    if (!Number.isInteger(offset) || offset < 0) {
      throw new TypeError('StrapiClient: offset должен быть неотрицательным целым');
    }
    return this.#request(
      this.#buildPreviewUrl({ limit, offset, search, slug, misId }),
    );
  }

  /**
   * Черновик карточки новости, акции или вакансии для уже проверенной
   * preview-сессии. Тип ограничен allowlist, статус и populate задаёт сервер.
   */
  async fetchPreviewDocument(contentType, slug) {
    if (!PREVIEW_CONTENT_TYPES.has(contentType)) {
      throw new TypeError('StrapiClient: недопустимый тип материала для предпросмотра');
    }
    if (typeof slug !== 'string' || slug.trim() === '') {
      throw new TypeError('StrapiClient: не задан slug материала');
    }

    const url = new URL(`${this.#baseUrl}/api/${contentType}`);
    url.searchParams.set('status', 'draft');
    url.searchParams.set('filters[slug][$eq]', slug.trim());
    url.searchParams.set('populate', '*');
    url.searchParams.set('pagination[limit]', '1');
    return this.#request(url);
  }
}
