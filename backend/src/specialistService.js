import {
  DEFAULT_SPECIALISTS_EVENT_CACHE_MAX_ENTRIES,
  DEFAULT_SPECIALISTS_EVENT_CACHE_TTL_MS,
} from './config.js';
import { mergeSpecialists, selectStrapiByMisId } from './specialists.js';

export const EVENT_TYPE_CACHE_TTL_MS = DEFAULT_SPECIALISTS_EVENT_CACHE_TTL_MS;
export const EVENT_TYPE_CACHE_MAX_ENTRIES =
  DEFAULT_SPECIALISTS_EVENT_CACHE_MAX_ENTRIES;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export class SpecialistsCacheUnavailableError extends Error {
  constructor() {
    super('Specialist caches are not available');
    this.name = 'SpecialistsCacheUnavailableError';
    this.code = 'cache_unavailable';
  }
}

export class SpecialistMisUnavailableError extends Error {
  constructor() {
    super('MIS specialists are unavailable');
    this.name = 'SpecialistMisUnavailableError';
    this.code = 'mis_unavailable';
  }
}

export class SpecialistStrapiUnavailableError extends Error {
  constructor() {
    super('Strapi client is not configured');
    this.name = 'SpecialistStrapiUnavailableError';
    this.code = 'strapi_unavailable';
  }
}

function extractSpecialistsList(cached) {
  if (Array.isArray(cached)) return cached;
  if (isPlainObject(cached) && Array.isArray(cached.specialists)) {
    return cached.specialists;
  }
  return null;
}

function validateStore(store, name) {
  if (!store || typeof store.read !== 'function') {
    throw new TypeError(`SpecialistsService: не задан ${name}`);
  }
}

/**
 * LRU-хранилище записей по event_type. TTL проверяет сервис, чтобы
 * просроченная запись оставалась доступной как stale-fallback при ошибке МИС.
 */
export class EventTypeLruCache {
  #maxEntries;
  #entries = new Map();

  constructor({ maxEntries = EVENT_TYPE_CACHE_MAX_ENTRIES } = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
      throw new TypeError('EventTypeLruCache: maxEntries должен быть положительным целым');
    }
    this.#maxEntries = maxEntries;
  }

  get size() {
    return this.#entries.size;
  }

  get maxEntries() {
    return this.#maxEntries;
  }

  get(key) {
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry;
  }

  set(key, value, fetchedAt) {
    if (this.#entries.has(key)) this.#entries.delete(key);
    this.#entries.set(key, { value, fetchedAt });

    while (this.#entries.size > this.#maxEntries) {
      const oldestKey = this.#entries.keys().next().value;
      this.#entries.delete(oldestKey);
    }
  }

  has(key) {
    return this.#entries.has(key);
  }

  clear() {
    this.#entries.clear();
  }
}

export async function refreshMisSpecialists({
  misClient,
  cacheStore,
  now = () => new Date(),
}) {
  if (!misClient || typeof misClient.fetchSpecialists !== 'function') {
    throw new TypeError('refreshMisSpecialists: не задан misClient');
  }
  if (!cacheStore || typeof cacheStore.refresh !== 'function') {
    throw new TypeError('refreshMisSpecialists: не задан cacheStore');
  }

  return cacheStore.refresh(async () => {
    const specialists = await misClient.fetchSpecialists();
    if (
      !Array.isArray(specialists) ||
      !specialists.every(isPlainObject)
    ) {
      throw new TypeError('refreshMisSpecialists: МИС вернула не массив врачей');
    }

    return {
      specialists,
      totalRecords: specialists.length,
      lastUpdated: now().toISOString(),
    };
  });
}

const strapiRefreshTails = new WeakMap();

/**
 * Обновления кеша Strapi сериализуются для одного CacheStore: вебхук не
 * пересекается с cron и не теряет событие, пришедшее во время загрузки.
 */
export function refreshStrapiSpecialists({
  strapiClient,
  cacheStore,
  now = () => new Date(),
  logger = console,
}) {
  if (!strapiClient || typeof strapiClient.fetchPublishedSpecialists !== 'function') {
    throw new TypeError('refreshStrapiSpecialists: не задан strapiClient');
  }
  if (!cacheStore || typeof cacheStore.refresh !== 'function') {
    throw new TypeError('refreshStrapiSpecialists: не задан cacheStore');
  }

  let queue = strapiRefreshTails.get(cacheStore);
  if (!queue) {
    queue = { tail: Promise.resolve() };
    strapiRefreshTails.set(cacheStore, queue);
  }

  const run = queue.tail.then(async () => {
    const specialists = await strapiClient.fetchPublishedSpecialists();
    if (!Array.isArray(specialists) || !specialists.every(isPlainObject)) {
      throw new TypeError('refreshStrapiSpecialists: Strapi вернула не массив врачей');
    }

    const { duplicates } = selectStrapiByMisId(specialists);
    if (duplicates > 0 && logger && typeof logger.warn === 'function') {
      logger.warn(
        `В кеше Strapi найдены дубли misId: ${duplicates}. Используются записи с самой ранней createdAt.`,
      );
    }

    return cacheStore.refresh(async () => ({
      specialists,
      totalRecords: specialists.length,
      lastUpdated: now().toISOString(),
    }));
  });

  queue.tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export class SpecialistsService {
  #misCacheStore;
  #strapiCacheStore;
  #misClient;
  #strapiClient;
  #misBaseUrl;
  #strapiBaseUrl;
  #eventCacheTtlMs;
  #eventCache;
  #now;
  #logger;
  #memory = { mis: null, strapi: null };
  #eventTypeInFlight = new Map();

  constructor({
    misCacheStore,
    strapiCacheStore,
    misClient,
    strapiClient = null,
    misBaseUrl,
    strapiBaseUrl = null,
    eventCacheTtlMs = EVENT_TYPE_CACHE_TTL_MS,
    eventCacheMaxEntries = EVENT_TYPE_CACHE_MAX_ENTRIES,
    now = () => Date.now(),
    logger = console,
  } = {}) {
    validateStore(misCacheStore, 'misCacheStore');
    validateStore(strapiCacheStore, 'strapiCacheStore');
    if (!misClient || typeof misClient.fetchSpecialists !== 'function') {
      throw new TypeError('SpecialistsService: не задан misClient');
    }
    if (
      typeof eventCacheTtlMs !== 'number' ||
      !Number.isFinite(eventCacheTtlMs) ||
      eventCacheTtlMs <= 0
    ) {
      throw new TypeError('SpecialistsService: TTL должен быть положительным числом');
    }

    this.#misCacheStore = misCacheStore;
    this.#strapiCacheStore = strapiCacheStore;
    this.#misClient = misClient;
    this.#strapiClient = strapiClient;
    this.#misBaseUrl = misBaseUrl;
    this.#strapiBaseUrl = strapiBaseUrl;
    this.#eventCacheTtlMs = eventCacheTtlMs;
    this.#eventCache = new EventTypeLruCache({ maxEntries: eventCacheMaxEntries });
    this.#now = now;
    this.#logger = logger;
  }

  get eventCacheSize() {
    return this.#eventCache.size;
  }

  #remember(kind, specialists) {
    this.#memory[kind] = specialists;
  }

  async #readKind(kind) {
    const store = kind === 'mis' ? this.#misCacheStore : this.#strapiCacheStore;
    let cached;
    try {
      cached = await store.read();
    } catch {
      cached = null;
    }

    const specialists = extractSpecialistsList(cached);
    if (specialists) {
      this.#remember(kind, specialists);
      return specialists;
    }
    return this.#memory[kind];
  }

  async #readBoth() {
    const [mis, strapi] = await Promise.all([
      this.#readKind('mis'),
      this.#readKind('strapi'),
    ]);
    if (!mis || !strapi) throw new SpecialistsCacheUnavailableError();
    return { mis, strapi };
  }

  #merge(mis, strapi) {
    return mergeSpecialists(mis, strapi, {
      misBaseUrl: this.#misBaseUrl,
      strapiBaseUrl: this.#strapiBaseUrl,
    });
  }

  async getGlobalSpecialists() {
    const { mis, strapi } = await this.#readBoth();
    return this.#merge(mis, strapi);
  }

  async getSpecialistById(id) {
    const specialists = await this.getGlobalSpecialists();
    const wanted = String(id);
    return specialists.find((specialist) => String(specialist.id) === wanted) ?? null;
  }

  async #fetchEventType(key) {
    const existing = this.#eventTypeInFlight.get(key);
    if (existing) return existing;

    const eventType = /^\d+$/.test(key) ? Number(key) : key;
    const request = (async () => {
      try {
        const specialists = await this.#misClient.fetchSpecialists({ eventType });
        if (!Array.isArray(specialists)) {
          throw new SpecialistMisUnavailableError();
        }
        return specialists;
      } finally {
        this.#eventTypeInFlight.delete(key);
      }
    })();

    this.#eventTypeInFlight.set(key, request);
    return request;
  }

  /**
   * Список врачей по услуге. В памяти хранится именно ответ МИС, а кеш
   * Strapi подмешивается при каждом чтении, поэтому вебхук сразу виден.
   */
  async getSpecialistsForEventType(eventType) {
    if (
      (typeof eventType !== 'number' && typeof eventType !== 'string') ||
      String(eventType).trim() === ''
    ) {
      throw new TypeError('SpecialistsService: не задан event_type');
    }
    const key = String(eventType).trim();
    const { strapi } = await this.#readBoth();

    const cachedEntry = this.#eventCache.get(key);
    const now = this.#now();
    if (
      cachedEntry &&
      now - cachedEntry.fetchedAt < this.#eventCacheTtlMs
    ) {
      return this.#merge(cachedEntry.value, strapi);
    }

    try {
      const fresh = await this.#fetchEventType(key);
      this.#eventCache.set(key, fresh, this.#now());
      return this.#merge(fresh, strapi);
    } catch (error) {
      if (cachedEntry) return this.#merge(cachedEntry.value, strapi);
      if (error instanceof SpecialistMisUnavailableError) throw error;
      throw new SpecialistMisUnavailableError();
    }
  }

  async refreshMis() {
    const cached = await refreshMisSpecialists({
      misClient: this.#misClient,
      cacheStore: this.#misCacheStore,
      now: () => new Date(this.#now()),
    });
    this.#remember('mis', cached.specialists);
    return cached;
  }

  async refreshStrapi() {
    if (!this.#strapiClient) throw new SpecialistStrapiUnavailableError();
    const cached = await refreshStrapiSpecialists({
      strapiClient: this.#strapiClient,
      cacheStore: this.#strapiCacheStore,
      now: () => new Date(this.#now()),
      logger: this.#logger,
    });
    this.#remember('strapi', cached.specialists);
    return cached;
  }
}
