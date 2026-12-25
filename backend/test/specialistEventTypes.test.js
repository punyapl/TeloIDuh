import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { MisClient, MisError } from '../src/misClient.js';
import {
  SPECIALIST_EVENT_TYPES_CACHE_MAX_ENTRIES,
  SPECIALIST_EVENT_TYPES_CACHE_TTL_MS,
  SpecialistEventTypesService,
} from '../src/specialistEventTypesService.js';

const ORIGIN = 'https://site.example';
const HIGH_LIMITS = {
  general: { limit: 1000 },
  sensitive: { limit: 1000 },
};

const rawServices = [
  {
    id: 10,
    name: 'УЗИ сердца',
    category: 'Диагностика',
    price: 2500,
    duration: 30,
    group: { id: 2, name: 'Диагностика / УЗИ' },
  },
];

function createHarness({ ttlMs = 1000, maxEntries = 100 } = {}) {
  const clock = { now: 1_000_000 };
  const state = {
    calls: [],
    fail: new Set(),
    servicesBySpecialist: new Map(),
    gate: null,
  };
  const misClient = {
    async fetchEventTypes({ specialist } = {}) {
      state.calls.push(specialist);
      if (state.gate) await state.gate;
      if (state.fail.has(specialist)) throw new Error('private-upstream-marker');
      return state.servicesBySpecialist.get(specialist) ?? rawServices;
    },
  };
  const service = new SpecialistEventTypesService({
    misClient,
    ttlMs,
    maxEntries,
    now: () => clock.now,
  });
  const cacheStore = {
    read: async () => ({
      eventTypes: [{ id: 999, name: 'Услуга из JSON-кеша', group: { id: 1, name: 'Кеш' } }],
      lastUpdated: '2026-12-23T10:00:00.000Z',
    }),
  };
  const app = createApp({
    config: { originWhitelist: [ORIGIN] },
    cacheStore,
    rateLimits: HIGH_LIMITS,
    specialistEventTypesService: service,
  });
  return { app, service, state, clock };
}

describe('кеш услуг врача', () => {
  it('использует TTL 10 минут и LRU на 100 ключей по умолчанию', () => {
    assert.equal(SPECIALIST_EVENT_TYPES_CACHE_TTL_MS, 10 * 60 * 1000);
    assert.equal(SPECIALIST_EVENT_TYPES_CACHE_MAX_ENTRIES, 100);
  });

  it('кеширует specialist по TTL, отдаёт stale при сбое и не трогает JSON-кеш', async () => {
    const { app, state, clock } = createHarness({ ttlMs: 1000 });

    const first = await request(app)
      .get('/api/eventTypeList')
      .query({ specialist: '42', limit: '500' });
    assert.equal(first.status, 200);
    assert.equal(first.body.status, 'success');
    assert.equal(first.body.data.list[0].name, 'УЗИ сердца');
    assert.equal(first.body.data.list[0].group.name, 'Диагностика');
    assert.equal(first.body.data.list[0].group.subgroup.id, 'uzi');
    assert.equal(first.body.data.meta.total, 1);
    assert.deepEqual(state.calls, [42]);

    const cached = await request(app)
      .get('/api/eventTypeList')
      .query({ specialist: '42' });
    assert.equal(cached.status, 200);
    assert.deepEqual(state.calls, [42]);

    clock.now += 999;
    const freshCache = await request(app)
      .get('/api/eventTypeList')
      .query({ specialist: '42' });
    assert.equal(freshCache.status, 200);
    assert.deepEqual(state.calls, [42]);

    clock.now += 1;
    const afterTtl = await request(app)
      .get('/api/eventTypeList')
      .query({ specialist: '42' });
    assert.equal(afterTtl.status, 200);
    assert.deepEqual(state.calls, [42, 42]);

    clock.now += 1000;
    state.fail.add(42);
    const stale = await request(app)
      .get('/api/eventTypeList')
      .query({ specialist: '42' });
    assert.equal(stale.status, 200);
    assert.equal(stale.body.data.list[0].name, 'УЗИ сердца');
    assert.deepEqual(state.calls, [42, 42, 42]);

    state.fail.add(77);
    const unavailable = await request(app)
      .get('/api/eventTypeList')
      .query({ specialist: '77' });
    assert.equal(unavailable.status, 502);
    assert.deepEqual(unavailable.body, {
      status: 'error',
      error: { type: 'mis_unavailable', message: 'MIS is unavailable' },
    });
    assert.equal(JSON.stringify(unavailable.body).includes('private-upstream-marker'), false);

    const callsBeforeJson = state.calls.length;
    const jsonCache = await request(app).get('/api/eventTypeList');
    assert.equal(jsonCache.status, 200);
    assert.equal(jsonCache.body.data.list[0].id, 999);
    const filteredCache = await request(app)
      .get('/api/getCachedServices')
      .query({ specialist: '42' });
    assert.equal(filteredCache.status, 200);
    assert.equal(filteredCache.body.data.list[0].id, 999);
    assert.equal(state.calls.length, callsBeforeJson);
  });

  it('ограничивает in-memory кеш specialist через LRU', async () => {
    const { app, service, state } = createHarness({
      ttlMs: 1_000_000,
      maxEntries: 2,
    });
    state.servicesBySpecialist.set(11, rawServices);
    state.servicesBySpecialist.set(12, rawServices);
    state.servicesBySpecialist.set(13, rawServices);
    const get = (specialist) =>
      request(app).get('/api/eventTypeList').query({ specialist });

    await get('11');
    await get('12');
    await get('11');
    await get('13');
    await get('11');
    await get('12');
    assert.deepEqual(state.calls, [11, 12, 13, 12]);
    assert.equal(service.cacheSize, 2);
  });

  it('объединяет одновременные запросы одного specialist', async () => {
    const { app, state } = createHarness();
    let release;
    state.gate = new Promise((resolve) => {
      release = resolve;
    });
    const pending = Promise.all([
      request(app).get('/api/eventTypeList').query({ specialist: '42' }),
      request(app).get('/api/eventTypeList').query({ specialist: '42' }),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(state.calls, [42]);
    release();
    const responses = await pending;
    assert.equal(responses[0].status, 200);
    assert.equal(responses[1].status, 200);
    assert.deepEqual(state.calls, [42]);
  });

  it('отклоняет некорректный specialist безопасным 400 и не вызывает МИС', async () => {
    const { app, state } = createHarness();
    for (const specialist of ['abc', '0', '1.5', '', ['42', '43']]) {
      const response = await request(app)
        .get('/api/eventTypeList')
        .query({ specialist });
      assert.equal(response.status, 400);
      assert.deepEqual(response.body, {
        status: 'error',
        error: { type: 'invalid_specialist', message: 'Invalid specialist' },
      });
    }
    assert.deepEqual(state.calls, []);
  });
});

describe('MisClient.fetchEventTypes с specialist', () => {
  it('добавляет specialist в каждую страницу запроса и сохраняет общий вызов без него', async () => {
    const seen = [];
    const client = new MisClient({
      baseUrl: 'https://mis.example/api/v2/entry',
      token: 'unit-test-not-a-real-token',
      pageDelayMs: 0,
      fetchImpl: async (url) => {
        const page = Number(url.searchParams.get('page'));
        seen.push({
          page,
          limit: url.searchParams.get('limit'),
          specialist: url.searchParams.get('specialist'),
        });
        return new Response(
          JSON.stringify({
            status: 'success',
            data: {
              list: page === 1 ? [{ id: 10 }] : [{ id: 11 }],
              meta: { hasMore: page === 1 },
            },
          }),
          { status: 200 },
        );
      },
    });

    const specialistServices = await client.fetchEventTypes({ specialist: 42 });
    assert.deepEqual(specialistServices, [{ id: 10 }, { id: 11 }]);
    assert.deepEqual(seen, [
      { page: 1, limit: '500', specialist: '42' },
      { page: 2, limit: '500', specialist: '42' },
    ]);

    seen.length = 0;
    await client.fetchEventTypes();
    assert.deepEqual(seen, [
      { page: 1, limit: '500', specialist: null },
      { page: 2, limit: '500', specialist: null },
    ]);
  });

  it('отклоняет неверный specialist как MisError до сетевого запроса', async () => {
    let calls = 0;
    const client = new MisClient({
      baseUrl: 'https://mis.example/api/v2/entry',
      token: 'unit-test-not-a-real-token',
      fetchImpl: async () => {
        calls += 1;
        return new Response('{}', { status: 200 });
      },
    });
    for (const specialist of ['abc', 0, -1, 1.5, '', {}]) {
      await assert.rejects(
        client.fetchEventTypes({ specialist }),
        (error) => error instanceof MisError && error.code === 'mis_invalid_request',
      );
    }
    assert.equal(calls, 0);
  });
});
