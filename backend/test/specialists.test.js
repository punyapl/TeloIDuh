import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { CacheStore } from '../src/cache.js';
import {
  ConfigError,
  DEFAULT_SPECIALISTS_EVENT_CACHE_MAX_ENTRIES,
  DEFAULT_SPECIALISTS_EVENT_CACHE_TTL_MS,
  loadConfig,
} from '../src/config.js';
import { MisClient, MisError } from '../src/misClient.js';
import {
  SpecialistsService,
  refreshMisSpecialists,
  refreshStrapiSpecialists,
} from '../src/specialistService.js';
import {
  filterSpecialists,
  mergeSpecialists,
  selectSpecialistPhoto,
  selectStrapiByMisId,
} from '../src/specialists.js';
import { StrapiClient } from '../src/strapiClient.js';

const ORIGIN = 'https://site.example';
const MIS_BASE_URL = 'https://mis.example/api/v2/entry';
const STRAPI_BASE_URL = 'https://strapi.example';
const WEBHOOK_SECRET = 'unit-test-webhook-secret';
const NOW = '2026-12-22T10:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const HIGH_LIMITS = {
  general: { limit: 1000 },
  sensitive: { limit: 1000 },
};

const rawMis = [
  {
    id: 1,
    name: 'Иванов Иван Иванович',
    speciality: ['Терапевт', 'Кардиолог'],
    photo: '/uploads/ivanov-mis.jpg',
  },
  {
    id: 2,
    name: 'Петров Пётр Петрович',
    speciality: ['Хирург'],
    photo: 'https://cdn.mis.example/petrov.jpg',
  },
  {
    id: 3,
    name: 'Сидорова Анна Сергеевна',
    speciality: ['Невролог'],
    photo: '/uploads/sidorova.jpg',
  },
];

function makeStrapi(overrides = {}) {
  return {
    id: 100,
    misId: '1',
    fullName: 'Иванов Иван Иванович',
    slug: 'ivanov-ivan-ivanovich',
    position: 'Врач-кардиолог',
    photo: { url: '/uploads/ivanov-strapi.jpg' },
    specialties: [{ id: 10, name: 'Кардиология', slug: 'kardiologiya' }],
    education: '<p>Диплом врача</p>',
    about: '**О враче**\n\nКратко о практике',
    accreditations: [
      {
        id: 1,
        type: 'accreditation',
        specialty: 'Кардиология',
        validUntil: '2029-12-31',
      },
    ],
    workSchedule: 'пн–пт 09:00–18:00',
    receptionHours: 'пн, ср, пт 10:00–14:00',
    documents: [
      { id: 5, url: '/uploads/diplom.pdf', name: 'diplom.pdf' },
      { id: 6, url: 'https://files.example/attest.pdf', name: 'attest.pdf' },
    ],
    createdAt: '2025-01-02T00:00:00.000Z',
    publishedAt: '2025-01-03T00:00:00.000Z',
    ...overrides,
  };
}

function defaultStrapiRecords() {
  return [
    makeStrapi(),
    makeStrapi({
      id: 101,
      misId: '2',
      fullName: 'Петров Пётр Петрович',
      slug: 'petrov-petr-petrovich',
      position: '',
      photo: null,
      specialties: [],
      education: '',
      about: null,
      accreditations: [],
      workSchedule: '',
      receptionHours: '',
      documents: [],
      createdAt: '2025-02-01T00:00:00.000Z',
    }),
    makeStrapi({
      id: 102,
      misId: '999',
      fullName: 'Только Strapi',
      slug: 'only-strapi',
    }),
  ];
}

async function makeTempDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'teloiduh-stage3-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

function makeServicesStub() {
  return {
    read: async () => ({ eventTypes: [], lastUpdated: null }),
  };
}

function createMisStub() {
  const state = {
    globalRecords: rawMis,
    byEvent: new Map(),
    failGlobal: false,
    failEvents: new Set(),
    calls: [],
  };

  return {
    state,
    async fetchSpecialists(options = {}) {
      const { eventType } = options ?? {};
      state.calls.push(eventType === undefined ? null : eventType);

      if (eventType === undefined) {
        if (state.failGlobal) throw new Error('mis-global-test-error');
        return state.globalRecords;
      }
      if (state.failEvents.has(String(eventType))) {
        throw new Error('mis-event-test-error');
      }
      return state.byEvent.get(String(eventType)) ?? [];
    },
  };
}

function createStrapiStub() {
  const state = {
    records: defaultStrapiRecords(),
    fail: false,
    errorMessage: 'strapi-test-error',
    calls: 0,
  };

  return {
    state,
    async fetchPublishedSpecialists() {
      state.calls += 1;
      if (state.fail) throw new Error(state.errorMessage);
      return state.records;
    },
  };
}

async function createServiceHarness(t, options = {}) {
  const directory = await makeTempDirectory(t);
  const misCacheStore = new CacheStore({
    filePath: path.join(directory, 'specialists-mis.json'),
  });
  const strapiCacheStore = new CacheStore({
    filePath: path.join(directory, 'specialists-strapi.json'),
  });
  const misStub = createMisStub();
  const strapiStub = createStrapiStub();
  const clock = { now: NOW_MS };
  const service = new SpecialistsService({
    misCacheStore,
    strapiCacheStore,
    misClient: misStub,
    strapiClient: strapiStub,
    misBaseUrl: MIS_BASE_URL,
    strapiBaseUrl: STRAPI_BASE_URL,
    eventCacheTtlMs: options.ttlMs ?? 60_000,
    eventCacheMaxEntries: options.maxEntries ?? 100,
    now: () => clock.now,
    logger: { warn() {} },
  });
  const app = createApp({
    config: {
      originWhitelist: [ORIGIN],
      strapiWebhookSecret: WEBHOOK_SECRET,
    },
    cacheStore: makeServicesStub(),
    specialistsService: service,
    rateLimits: HIGH_LIMITS,
  });

  return {
    directory,
    misCacheStore,
    strapiCacheStore,
    misStub,
    strapiStub,
    clock,
    service,
    app,
  };
}

async function seedBothCaches(service) {
  await service.refreshMis();
  await service.refreshStrapi();
}

describe('слияние врачей МИС и Strapi', () => {
  it('выбирает фото Strapi, а фото МИС использует только как fallback', () => {
    const misPhoto = 'https://mis.example/uploads/doctor-mis.jpg';
    const strapiBaseUrl = 'https://strapi.example';

    assert.equal(
      selectSpecialistPhoto({
        strapiPhoto: { url: '/uploads/doctor-strapi.jpg' },
        misPhoto,
        strapiBaseUrl,
      }),
      'https://strapi.example/uploads/doctor-strapi.jpg',
    );
    assert.equal(
      selectSpecialistPhoto({
        strapiPhoto: ['/uploads/first-strapi.jpg', '/uploads/second-strapi.jpg'],
        misPhoto,
        strapiBaseUrl,
      }),
      'https://strapi.example/uploads/first-strapi.jpg',
    );
    assert.equal(
      selectSpecialistPhoto({ strapiPhoto: null, misPhoto, strapiBaseUrl }),
      misPhoto,
    );
    assert.equal(
      selectSpecialistPhoto({ strapiPhoto: '', misPhoto, strapiBaseUrl }),
      misPhoto,
    );
    assert.equal(
      selectSpecialistPhoto({ strapiPhoto: {}, misPhoto, strapiBaseUrl }),
      misPhoto,
    );
    assert.equal(
      selectSpecialistPhoto({
        strapiPhoto: { url: 'javascript:alert(1)' },
        misPhoto,
        strapiBaseUrl,
      }),
      misPhoto,
    );
    assert.equal(
      selectSpecialistPhoto({ strapiPhoto: null, misPhoto: null, strapiBaseUrl }),
      null,
    );
  });

  it('отдаёт Strapi-поля, сохраняет id МИС и slug, добирает фото и специальности из МИС', () => {
    const merged = mergeSpecialists(rawMis, defaultStrapiRecords(), {
      misBaseUrl: MIS_BASE_URL,
      strapiBaseUrl: STRAPI_BASE_URL,
    });

    assert.deepEqual(
      merged.map((specialist) => specialist.id),
      [1, 2, 3],
    );
    assert.deepEqual(merged[0], {
      id: 1,
      fullName: 'Иванов Иван Иванович',
      slug: 'ivanov-ivan-ivanovich',
      position: 'Врач-кардиолог',
      photo: 'https://strapi.example/uploads/ivanov-strapi.jpg',
      specialties: ['Кардиология'],
      education: '<p>Диплом врача</p>',
      about: '**О враче**\n\nКратко о практике',
      accreditations: [
        {
          type: 'accreditation',
          specialty: 'Кардиология',
          validUntil: '2029-12-31',
        },
      ],
      workSchedule: 'пн–пт 09:00–18:00',
      receptionHours: 'пн, ср, пт 10:00–14:00',
      documents: [
        { url: 'https://strapi.example/uploads/diplom.pdf', name: 'diplom.pdf' },
        { url: 'https://files.example/attest.pdf', name: 'attest.pdf' },
      ],
      incomplete: false,
    });

    assert.equal(merged[1].id, 2);
    assert.equal(merged[1].fullName, 'Петров Пётр Петрович');
    assert.equal(merged[1].slug, 'petrov-petr-petrovich');
    assert.equal(merged[1].photo, 'https://cdn.mis.example/petrov.jpg');
    assert.deepEqual(merged[1].specialties, ['Хирург']);
    assert.equal(merged[1].position, '');
    assert.equal(merged[1].education, '');
    assert.equal(merged[1].about, null);
    assert.deepEqual(merged[1].accreditations, []);
    assert.equal(merged[1].workSchedule, '');
    assert.equal(merged[1].receptionHours, '');
    assert.deepEqual(merged[1].documents, []);
    assert.equal(merged[1].incomplete, true);
  });

  it('врача только из МИС отдаёт с incomplete, а врача только из Strapi — нет', () => {
    const merged = mergeSpecialists(rawMis, defaultStrapiRecords(), {
      misBaseUrl: MIS_BASE_URL,
      strapiBaseUrl: STRAPI_BASE_URL,
    });

    assert.deepEqual(merged[2], {
      id: 3,
      fullName: 'Сидорова Анна Сергеевна',
      slug: null,
      position: '',
      photo: 'https://mis.example/uploads/sidorova.jpg',
      specialties: ['Невролог'],
      education: '',
      about: null,
      accreditations: [],
      workSchedule: '',
      receptionHours: '',
      documents: [],
      incomplete: true,
    });
    assert.equal(merged.some((specialist) => specialist.id === 999), false);
    assert.equal(merged.some((specialist) => specialist.fullName === 'Только Strapi'), false);
  });

  it('переносит необязательное about из Strapi и не включает его в incomplete', () => {
    const withAbout = makeStrapi({ about: '**О враче**\n\nТекст' });
    const withoutAbout = makeStrapi({ misId: '2', about: null });

    const withAboutMerged = mergeSpecialists([rawMis[0]], [withAbout], {
      misBaseUrl: MIS_BASE_URL,
      strapiBaseUrl: STRAPI_BASE_URL,
    });
    assert.equal(withAboutMerged[0].about, '**О враче**\n\nТекст');
    assert.equal(withAboutMerged[0].incomplete, false);

    const withoutAboutMerged = mergeSpecialists([rawMis[1]], [withoutAbout], {
      misBaseUrl: MIS_BASE_URL,
      strapiBaseUrl: STRAPI_BASE_URL,
    });
    assert.equal(withoutAboutMerged[0].about, null);
    assert.equal(withoutAboutMerged[0].incomplete, false);
  });

  it('при дублях misId в Strapi берёт запись с самой ранней createdAt', () => {
    const earlier = makeStrapi({
      id: 1,
      fullName: 'Ранняя запись',
      createdAt: '2024-01-01T00:00:00.000Z',
    });
    const later = makeStrapi({
      id: 2,
      fullName: 'Поздняя запись',
      createdAt: '2025-06-01T00:00:00.000Z',
    });

    const { byMisId, duplicates } = selectStrapiByMisId([later, earlier]);
    assert.equal(duplicates, 1);
    assert.equal(byMisId.get('1'), earlier);

    const merged = mergeSpecialists([rawMis[0]], [later, earlier], {
      misBaseUrl: MIS_BASE_URL,
      strapiBaseUrl: STRAPI_BASE_URL,
    });
    assert.equal(merged.length, 1);
    assert.equal(merged[0].fullName, 'Ранняя запись');
    assert.equal(merged[0].incomplete, false);
  });

  it('поиск и пагинация учитывают неполных врачей', () => {
    const merged = mergeSpecialists(rawMis, defaultStrapiRecords(), {
      misBaseUrl: MIS_BASE_URL,
      strapiBaseUrl: STRAPI_BASE_URL,
    });

    const all = filterSpecialists(merged, {});
    assert.deepEqual(all.meta, { hasMore: false, limit: 3, page: 1, total: 3 });

    const secondPage = filterSpecialists(merged, { limit: '2', page: '2' });
    assert.deepEqual(
      secondPage.list.map((specialist) => specialist.id),
      [3],
    );
    assert.deepEqual(secondPage.meta, { hasMore: false, limit: 2, page: 2, total: 3 });

    const byMisOnlySpecialty = filterSpecialists(merged, { search: 'ХИРУРГ' });
    assert.deepEqual(
      byMisOnlySpecialty.list.map((specialist) => specialist.id),
      [2],
    );
    assert.equal(byMisOnlySpecialty.list[0].incomplete, true);

    const byName = filterSpecialists(merged, { search: 'сидорова' });
    assert.deepEqual(
      byName.list.map((specialist) => specialist.id),
      [3],
    );
    assert.equal(byName.list[0].incomplete, true);
  });
});

describe('клиенты МИС и Strapi', () => {
  it('MisClient.fetchSpecialists передаёт event_type и читает data.list', async () => {
    const seen = [];
    const client = new MisClient({
      baseUrl: MIS_BASE_URL,
      token: 'unit-test-token',
      pageDelayMs: 0,
      fetchImpl: async (url) => {
        seen.push(url);
        return new Response(
          JSON.stringify({ status: 'success', data: { list: [rawMis[0]] } }),
          { status: 200 },
        );
      },
    });

    const specialists = await client.fetchSpecialists({ eventType: 42 });
    assert.deepEqual(specialists, [rawMis[0]]);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].pathname, '/api/v2/entry/specialists');
    assert.equal(seen[0].searchParams.get('event_type'), '42');
    assert.equal(seen[0].searchParams.has('page'), false);
  });

  it('MisClient.fetchSpecialists дочитывает страницы по data.meta.hasMore', async () => {
    const seen = [];
    const client = new MisClient({
      baseUrl: MIS_BASE_URL,
      token: 'unit-test-token',
      pageDelayMs: 0,
      fetchImpl: async (url) => {
        seen.push(url);
        const page = Number(url.searchParams.get('page') ?? '1');
        return new Response(
          JSON.stringify({
            status: 'success',
            data: {
              list: [{ id: page, name: `Врач ${page}` }],
              meta: { hasMore: page < 2 },
            },
          }),
          { status: 200 },
        );
      },
    });

    const specialists = await client.fetchSpecialists();
    assert.deepEqual(
      specialists.map((specialist) => specialist.id),
      [1, 2],
    );
    assert.equal(seen[0].searchParams.has('page'), false);
    assert.equal(seen[1].searchParams.get('page'), '2');
  });

  it('MisClient.fetchSpecialists отклоняет неожиданную оболочку ответа', async () => {
    const client = new MisClient({
      baseUrl: MIS_BASE_URL,
      token: 'unit-test-token',
      pageDelayMs: 0,
      fetchImpl: async () =>
        new Response(JSON.stringify({ status: 'success', data: { list: 'oops' } }), {
          status: 200,
        }),
    });

    await assert.rejects(
      client.fetchSpecialists(),
      (error) => error instanceof MisError && error.code === 'mis_invalid_response',
    );
  });

  it('StrapiClient загружает опубликованных врачей со связями по всем страницам', async () => {
    const calls = [];
    const client = new StrapiClient({
      baseUrl: `${STRAPI_BASE_URL}/`,
      token: 'unit-test-strapi-token',
      pageSize: 100,
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        const page = Number(url.searchParams.get('pagination[page]'));
        return new Response(
          JSON.stringify({
            data: [{ id: page }],
            meta: { pagination: { page, pageSize: 100, pageCount: 2 } },
          }),
          { status: 200 },
        );
      },
    });

    const records = await client.fetchPublishedSpecialists();
    assert.deepEqual(records, [{ id: 1 }, { id: 2 }]);
    assert.equal(calls.length, 2);

    const firstUrl = calls[0].url;
    assert.equal(firstUrl.pathname, '/api/specialists');
    assert.equal(firstUrl.searchParams.get('status'), 'published');
    assert.deepEqual(
      ['0', '1', '2', '3'].map((index) =>
        firstUrl.searchParams.get(`populate[${index}]`),
      ),
      ['photo', 'specialties', 'documents', 'accreditations'],
    );
    assert.equal(firstUrl.searchParams.get('pagination[page]'), '1');
    assert.equal(firstUrl.searchParams.get('pagination[pageSize]'), '100');
    assert.equal(
      calls[0].init.headers.Authorization,
      'Bearer unit-test-strapi-token',
    );
    assert.equal(calls[0].init.redirect, 'error');
    assert.equal(calls[1].url.searchParams.get('pagination[page]'), '2');
  });
});

describe('кеши врачей и сериализация обновлений', () => {
  it('refreshMisSpecialists сохраняет последний удачный кеш при ошибке', async (t) => {
    const directory = await makeTempDirectory(t);
    const cacheStore = new CacheStore({
      filePath: path.join(directory, 'specialists-mis.json'),
    });
    let fail = false;
    const misClient = {
      async fetchSpecialists() {
        if (fail) throw new Error('тестовый сбой МИС');
        return rawMis;
      },
    };

    const first = await refreshMisSpecialists({
      misClient,
      cacheStore,
      now: () => new Date(NOW),
    });
    assert.equal(first.totalRecords, 3);
    assert.equal(first.lastUpdated, NOW);
    assert.deepEqual(first.specialists, rawMis);
    assert.deepEqual(await cacheStore.read(), first);

    fail = true;
    await assert.rejects(
      refreshMisSpecialists({ misClient, cacheStore }),
      /тестовый сбой МИС/,
    );
    assert.deepEqual(await cacheStore.read(), first);
    assert.deepEqual(await fs.readdir(directory), ['specialists-mis.json']);
  });

  it('refreshStrapiSpecialists пишет warning о дублях без персональных данных', async (t) => {
    const directory = await makeTempDirectory(t);
    const cacheStore = new CacheStore({
      filePath: path.join(directory, 'specialists-strapi.json'),
    });
    const secretName = 'Секретное ФИО Дубля';
    const warnings = [];
    const strapiClient = {
      async fetchPublishedSpecialists() {
        return [
          makeStrapi({
            id: 1,
            fullName: secretName,
            createdAt: '2024-01-01T00:00:00.000Z',
          }),
          makeStrapi({
            id: 2,
            fullName: 'Другая запись',
            createdAt: '2025-01-01T00:00:00.000Z',
          }),
        ];
      },
    };

    const cached = await refreshStrapiSpecialists({
      strapiClient,
      cacheStore,
      now: () => new Date(NOW),
      logger: { warn: (message) => warnings.push(message) },
    });

    assert.equal(cached.totalRecords, 2);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /дубли misId: 1/);
    assert.equal(warnings[0].includes(secretName), false);
  });

  it('сериализует одновременные обновления Strapi и не запускает их параллельно', async (t) => {
    const directory = await makeTempDirectory(t);
    const cacheStore = new CacheStore({
      filePath: path.join(directory, 'specialists-strapi.json'),
    });
    let active = 0;
    let maxActive = 0;
    let calls = 0;
    const strapiClient = {
      async fetchPublishedSpecialists() {
        calls += 1;
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 15));
        active -= 1;
        return [makeStrapi({ id: calls })];
      },
    };
    const refresh = () =>
      refreshStrapiSpecialists({
        strapiClient,
        cacheStore,
        now: () => new Date(NOW),
        logger: { warn() {} },
      });

    await Promise.all([refresh(), refresh()]);
    assert.equal(calls, 2);
    assert.equal(maxActive, 1);
  });

  it('refreshStrapiSpecialists заменяет кеш атомарно через tmp и rename', async (t) => {
    const directory = await makeTempDirectory(t);
    const filePath = path.join(directory, 'specialists-strapi.json');
    await fs.writeFile(filePath, JSON.stringify({ specialists: [{ old: true }] }), 'utf8');

    let releaseRename;
    const renameGate = new Promise((resolve) => {
      releaseRename = resolve;
    });
    let signalRenameStarted;
    const renameStarted = new Promise((resolve) => {
      signalRenameStarted = resolve;
    });
    t.after(() => releaseRename());

    const atomicFs = {
      ...fs,
      async rename(oldPath, newPath) {
        signalRenameStarted();
        await renameGate;
        return fs.rename(oldPath, newPath);
      },
    };
    const cacheStore = new CacheStore({ filePath, fs: atomicFs });
    const strapiClient = {
      async fetchPublishedSpecialists() {
        return [makeStrapi()];
      },
    };

    const refreshing = refreshStrapiSpecialists({
      strapiClient,
      cacheStore,
      now: () => new Date(NOW),
      logger: { warn() {} },
    });
    await renameStarted;

    assert.deepEqual(JSON.parse(await fs.readFile(filePath, 'utf8')), {
      specialists: [{ old: true }],
    });
    const duringWrite = await fs.readdir(directory);
    assert.ok(duringWrite.some((name) => name.endsWith('.tmp')));

    releaseRename();
    const cached = await refreshing;
    assert.equal(cached.totalRecords, 1);
    assert.deepEqual(await fs.readdir(directory), ['specialists-strapi.json']);
  });
});

describe('сервис и маршруты врачей', () => {
  it('возвращает 503, пока не загружены оба кеша врачей', async (t) => {
    const harness = await createServiceHarness(t);

    for (const url of [
      '/api/specialists',
      '/api/specialists/1',
      '/api/specialists?event_type=42',
    ]) {
      const response = await request(harness.app).get(url);
      assert.equal(response.status, 503, url);
      assert.deepEqual(response.body, {
        status: 'error',
        error: {
          type: 'cache_unavailable',
          message: 'Cached data is not available',
        },
      });
    }

    await harness.service.refreshMis();
    const withOnlyMis = await request(harness.app).get('/api/specialists');
    assert.equal(withOnlyMis.status, 503);

    await harness.service.refreshStrapi();
    const ready = await request(harness.app).get('/api/specialists');
    assert.equal(ready.status, 200);
    assert.equal(ready.body.data.meta.total, 3);
    assert.deepEqual(
      ready.body.data.list.map((specialist) => specialist.id),
      [1, 2, 3],
    );
  });

  it('отдаёт объединённый список, карточку, поиск и пагинацию', async (t) => {
    const harness = await createServiceHarness(t);
    await seedBothCaches(harness.service);
    const callsAfterRefresh = harness.misStub.state.calls.length;

    const list = await request(harness.app).get('/api/specialists');
    assert.equal(list.status, 200);
    assert.equal(list.body.status, 'success');
    assert.equal(list.body.data.meta.total, 3);
    assert.equal(list.body.data.list[0].slug, 'ivanov-ivan-ivanovich');
    assert.equal(
      list.body.data.list[0].photo,
      'https://strapi.example/uploads/ivanov-strapi.jpg',
    );
    assert.equal(list.body.data.list[1].incomplete, true);
    assert.equal(
      list.body.data.list[1].photo,
      'https://cdn.mis.example/petrov.jpg',
    );
    assert.equal(list.body.data.list[2].slug, null);
    assert.equal(list.body.data.list[2].incomplete, true);

    const search = await request(harness.app)
      .get('/api/specialists')
      .query({ search: 'хирург' });
    assert.deepEqual(
      search.body.data.list.map((specialist) => specialist.id),
      [2],
    );
    assert.equal(search.body.data.list[0].incomplete, true);

    const page = await request(harness.app)
      .get('/api/specialists')
      .query({ limit: '2', page: '2' });
    assert.deepEqual(
      page.body.data.list.map((specialist) => specialist.id),
      [3],
    );
    assert.deepEqual(page.body.data.meta, {
      hasMore: false,
      limit: 2,
      page: 2,
      total: 3,
    });

    const card = await request(harness.app).get('/api/specialists/1');
    assert.equal(card.status, 200);
    assert.equal(card.body.data.id, 1);
    assert.equal(card.body.data.slug, 'ivanov-ivan-ivanovich');
    assert.equal(
      card.body.data.photo,
      'https://strapi.example/uploads/ivanov-strapi.jpg',
    );
    assert.equal(card.body.data.incomplete, false);

    const missing = await request(harness.app).get('/api/specialists/999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, {
      status: 'error',
      error: { type: 'not_found', message: 'Specialist not found' },
    });

    assert.equal(harness.misStub.state.calls.length, callsAfterRefresh);
  });

  it('кеширует event_type по TTL, подмешивает свежий Strapi и отдаёт stale при сбое МИС', async (t) => {
    const harness = await createServiceHarness(t, { ttlMs: 1000 });
    await seedBothCaches(harness.service);
    const { app, service, misStub, strapiStub, clock } = harness;
    misStub.state.calls.length = 0;
    misStub.state.byEvent.set('42', [rawMis[0]]);

    const first = await request(app)
      .get('/api/specialists')
      .query({ event_type: '42' });
    assert.equal(first.status, 200);
    assert.equal(first.body.data.meta.total, 1);
    assert.equal(first.body.data.list[0].id, 1);
    assert.equal(first.body.data.list[0].fullName, 'Иванов Иван Иванович');
    assert.deepEqual(misStub.state.calls, [42]);

    strapiStub.state.records = [
      makeStrapi({ fullName: 'Иванов Иван Иванович (Strapi v2)' }),
    ];
    await service.refreshStrapi();
    clock.now += 999;

    const second = await request(app)
      .get('/api/specialists')
      .query({ event_type: '42' });
    assert.equal(second.status, 200);
    assert.equal(second.body.data.list[0].fullName, 'Иванов Иван Иванович (Strapi v2)');
    assert.deepEqual(misStub.state.calls, [42]);

    clock.now += 1;
    misStub.state.byEvent.set('42', [rawMis[1]]);
    const afterTtl = await request(app)
      .get('/api/specialists')
      .query({ event_type: '42' });
    assert.equal(afterTtl.status, 200);
    assert.equal(afterTtl.body.data.list[0].id, 2);
    assert.equal(afterTtl.body.data.list[0].incomplete, true);
    assert.deepEqual(misStub.state.calls, [42, 42]);

    clock.now += 1000;
    misStub.state.failEvents.add('42');
    const stale = await request(app)
      .get('/api/specialists')
      .query({ event_type: '42' });
    assert.equal(stale.status, 200);
    assert.equal(stale.body.data.list[0].id, 2);
    assert.equal(stale.body.data.list[0].incomplete, true);
    assert.deepEqual(misStub.state.calls, [42, 42, 42]);

    misStub.state.failEvents.add('77');
    const noCache = await request(app)
      .get('/api/specialists')
      .query({ event_type: '77' });
    assert.equal(noCache.status, 502);
    assert.deepEqual(noCache.body, {
      status: 'error',
      error: { type: 'mis_unavailable', message: 'MIS is unavailable' },
    });
    assert.equal(JSON.stringify(noCache.body).includes('Сидорова'), false);
  });

  it('ограничивает in-memory кеш event_type через LRU', async (t) => {
    const harness = await createServiceHarness(t, {
      ttlMs: 1_000_000,
      maxEntries: 2,
    });
    await seedBothCaches(harness.service);
    const { app, service, misStub } = harness;
    misStub.state.calls.length = 0;
    for (const eventType of ['11', '12', '13']) {
      misStub.state.byEvent.set(eventType, [rawMis[0]]);
    }

    const get = (eventType) =>
      request(app).get('/api/specialists').query({ event_type: eventType });

    await get('11');
    await get('12');
    await get('11');
    await get('13');
    await get('11');
    await get('12');

    assert.deepEqual(misStub.state.calls, [11, 12, 13, 12]);
    assert.equal(service.eventCacheSize, 2);
  });

  it('отклоняет некорректный event_type безопасным 400', async (t) => {
    const harness = await createServiceHarness(t);
    await seedBothCaches(harness.service);
    const before = harness.misStub.state.calls.length;

    for (const eventType of ['abc', '0', '1.5', '']) {
      const response = await request(harness.app)
        .get('/api/specialists')
        .query({ event_type: eventType });
      assert.equal(response.status, 400, eventType);
      assert.deepEqual(response.body, {
        status: 'error',
        error: { type: 'invalid_event_type', message: 'Invalid event_type' },
      });
    }
    assert.equal(harness.misStub.state.calls.length, before);
  });
});

describe('вебхук Strapi', () => {
  it('проверяет секрет до разбора тела и до любых действий', async (t) => {
    const harness = await createServiceHarness(t);
    const marker = 'private-webhook-marker';
    const payload = { event: 'entry.publish', entry: { fullName: marker } };

    const missing = await request(harness.app)
      .post('/api/webhooks/strapi')
      .send(payload);
    assert.equal(missing.status, 401);
    assert.deepEqual(missing.body, {
      status: 'error',
      error: {
        type: 'invalid_webhook_secret',
        message: 'Invalid webhook secret',
      },
    });

    const wrong = await request(harness.app)
      .post('/api/webhooks/strapi')
      .set('X-Webhook-Secret', 'wrong-secret')
      .send(payload);
    assert.equal(wrong.status, 401);

    const malformed = await request(harness.app)
      .post('/api/webhooks/strapi')
      .set('Content-Type', 'application/json')
      .send('{"broken"');
    assert.equal(malformed.status, 401);
    assert.equal(malformed.body.error.type, 'invalid_webhook_secret');

    assert.equal(harness.strapiStub.state.calls, 0);
    assert.equal(await harness.strapiCacheStore.read(), null);
  });

  it('на события publish, unpublish и delete обновляет кеш, не используя тело как данные', async (t) => {
    const harness = await createServiceHarness(t);

    for (const event of ['entry.publish', 'entry.unpublish', 'entry.delete']) {
      const before = harness.strapiStub.state.calls;
      const marker = `private-${event}-entry`;
      const response = await request(harness.app)
        .post('/api/webhooks/strapi')
        .set('X-Webhook-Secret', WEBHOOK_SECRET)
        .send({ event, entry: { fullName: marker } });

      assert.equal(response.status, 200);
      assert.deepEqual(response.body, {
        status: 'success',
        data: { processed: true },
      });
      assert.equal(JSON.stringify(response.body).includes(marker), false);
      assert.equal(harness.strapiStub.state.calls, before + 1);
    }

    const cached = await harness.strapiCacheStore.read();
    assert.equal(cached.totalRecords, 3);
    assert.equal(JSON.stringify(cached).includes('private-'), false);

    const beforeUnknown = harness.strapiStub.state.calls;
    const unknown = await request(harness.app)
      .post('/api/webhooks/strapi')
      .set('X-Webhook-Secret', WEBHOOK_SECRET)
      .send({ event: 'entry.create', entry: { fullName: 'private-ignored' } });
    assert.equal(unknown.status, 200);
    assert.deepEqual(unknown.body, {
      status: 'success',
      data: { processed: false },
    });
    assert.equal(harness.strapiStub.state.calls, beforeUnknown);

    const bearer = await request(harness.app)
      .post('/api/webhooks/strapi')
      .set('Authorization', `Bearer ${WEBHOOK_SECRET}`)
      .send({ event: 'entry.publish' });
    assert.equal(bearer.status, 200);
    assert.equal(harness.strapiStub.state.calls, beforeUnknown + 1);
  });

  it('при ошибке обновления оставляет старый кеш и не раскрывает детали', async (t) => {
    const harness = await createServiceHarness(t);
    await harness.service.refreshStrapi();
    const before = await harness.strapiCacheStore.read();
    const marker = 'private-strapi-error-marker';
    harness.strapiStub.state.fail = true;
    harness.strapiStub.state.errorMessage = marker;

    const response = await request(harness.app)
      .post('/api/webhooks/strapi')
      .set('X-Webhook-Secret', WEBHOOK_SECRET)
      .send({ event: 'entry.publish', entry: { fullName: 'private-entry' } });

    assert.equal(response.status, 502);
    assert.deepEqual(response.body, {
      status: 'error',
      error: { type: 'refresh_failed', message: 'Strapi cache refresh failed' },
    });
    assert.equal(JSON.stringify(response.body).includes(marker), false);
    assert.deepEqual(await harness.strapiCacheStore.read(), before);
  });
});

describe('конфигурация кеша врачей', () => {
  const baseEnv = () => ({
    MIS_API_BASE_URL: MIS_BASE_URL,
    MIS_API_TOKEN: 'unit-test-token',
    ORIGIN_WHITELIST: ORIGIN,
  });

  it('использует TTL 10 минут и LRU 100 по умолчанию, значения можно задать в env', () => {
    const defaults = loadConfig(baseEnv());
    assert.equal(
      defaults.specialistsEventCacheTtlMs,
      DEFAULT_SPECIALISTS_EVENT_CACHE_TTL_MS,
    );
    assert.equal(defaults.specialistsEventCacheTtlMs, 600_000);
    assert.equal(
      defaults.specialistsEventCacheMaxEntries,
      DEFAULT_SPECIALISTS_EVENT_CACHE_MAX_ENTRIES,
    );
    assert.equal(defaults.specialistsEventCacheMaxEntries, 100);

    const custom = loadConfig({
      ...baseEnv(),
      SPECIALISTS_EVENT_CACHE_TTL_MS: '1500',
      SPECIALISTS_EVENT_CACHE_MAX_ENTRIES: '7',
    });
    assert.equal(custom.specialistsEventCacheTtlMs, 1500);
    assert.equal(custom.specialistsEventCacheMaxEntries, 7);
  });

  it('отклоняет некорректные значения TTL и лимита с именем переменной', () => {
    for (const value of ['0', '-1', 'abc', '1.5']) {
      assert.throws(
        () =>
          loadConfig({
            ...baseEnv(),
            SPECIALISTS_EVENT_CACHE_TTL_MS: value,
          }),
        (error) => error instanceof ConfigError && /SPECIALISTS_EVENT_CACHE_TTL_MS/.test(error.message),
      );
      assert.throws(
        () =>
          loadConfig({
            ...baseEnv(),
            SPECIALISTS_EVENT_CACHE_MAX_ENTRIES: value,
          }),
        (error) => error instanceof ConfigError && /SPECIALISTS_EVENT_CACHE_MAX_ENTRIES/.test(error.message),
      );
    }
  });
});
