export const SPECIALIST_EVENT_TYPES_CACHE_TTL_MS = 10 * 60 * 1000;
export const SPECIALIST_EVENT_TYPES_CACHE_MAX_ENTRIES = 100;

export class SpecialistEventTypesMisUnavailableError extends Error {
  constructor() {
    super('MIS event types are unavailable');
    this.name = 'SpecialistEventTypesMisUnavailableError';
    this.code = 'mis_unavailable';
  }
}

class SpecialistEventTypesLruCache {
  #maxEntries;
  #entries = new Map();

  constructor(maxEntries) {
    this.#maxEntries = maxEntries;
  }

  get size() {
    return this.#entries.size;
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
      this.#entries.delete(this.#entries.keys().next().value);
    }
  }
}

/**
 * In-memory LRU-кеш услуг конкретного врача. В отличие от общего каталога,
 * связи «услуга — врач» нет в JSON-кеше, поэтому запрос уходит в МИС.
 * Как и у врачей по event_type, просроченная запись остаётся stale-fallback.
 */
export class SpecialistEventTypesService {
  #misClient;
  #ttlMs;
  #now;
  #cache;
  #inFlight = new Map();

  constructor({
    misClient,
    ttlMs = SPECIALIST_EVENT_TYPES_CACHE_TTL_MS,
    maxEntries = SPECIALIST_EVENT_TYPES_CACHE_MAX_ENTRIES,
    now = () => Date.now(),
  } = {}) {
    if (!misClient || typeof misClient.fetchEventTypes !== 'function') {
      throw new TypeError('SpecialistEventTypesService: не задан misClient');
    }
    if (typeof ttlMs !== 'number' || !Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new TypeError('SpecialistEventTypesService: TTL должен быть положительным числом');
    }
    if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
      throw new TypeError('SpecialistEventTypesService: maxEntries должен быть положительным целым');
    }
    if (typeof now !== 'function') {
      throw new TypeError('SpecialistEventTypesService: now должен быть функцией');
    }

    this.#misClient = misClient;
    this.#ttlMs = ttlMs;
    this.#now = now;
    this.#cache = new SpecialistEventTypesLruCache(maxEntries);
  }

  get cacheSize() {
    return this.#cache.size;
  }

  #fetch(specialist, key) {
    const existing = this.#inFlight.get(key);
    if (existing) return existing;

    const request = (async () => {
      try {
        const services = await this.#misClient.fetchEventTypes({ specialist });
        if (!Array.isArray(services)) {
          throw new SpecialistEventTypesMisUnavailableError();
        }
        return services;
      } catch (error) {
        if (error instanceof SpecialistEventTypesMisUnavailableError) throw error;
        throw new SpecialistEventTypesMisUnavailableError();
      } finally {
        this.#inFlight.delete(key);
      }
    })();

    this.#inFlight.set(key, request);
    return request;
  }

  async getServicesForSpecialist(specialist) {
    if (!Number.isSafeInteger(specialist) || specialist <= 0) {
      throw new TypeError('SpecialistEventTypesService: не задан specialist');
    }
    const key = String(specialist);
    const cached = this.#cache.get(key);
    const now = this.#now();
    if (cached && now - cached.fetchedAt < this.#ttlMs) {
      return { services: cached.value, fetchedAt: cached.fetchedAt };
    }

    try {
      const services = await this.#fetch(specialist, key);
      const fetchedAt = this.#now();
      this.#cache.set(key, services, fetchedAt);
      return { services, fetchedAt };
    } catch (error) {
      if (cached) return { services: cached.value, fetchedAt: cached.fetchedAt };
      if (error instanceof SpecialistEventTypesMisUnavailableError) throw error;
      throw new SpecialistEventTypesMisUnavailableError();
    }
  }
}
