import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { CacheStore } from '../src/cache.js';
import {
  buildGroupsHierarchy,
  filterServices,
  generateSlug,
  parseGroupName,
  refreshServices,
  transformServicesWithSubgroups,
} from '../src/routes/services.js';

const NOW = '2026-12-22T10:00:00.000Z';

const rawServices = [
  {
    id: 10,
    name: 'УЗИ сердца',
    category: 'Диагностика',
    price: 2500,
    duration: 30,
    position: 20,
    group: { id: 2, name: 'Диагностика / УЗИ' },
  },
  {
    id: 11,
    name: 'УЗИ брюшной полости',
    category: 'Диагностика',
    price: 2100,
    duration: 30,
    position: 5,
    group: { id: 3, name: 'Диагностика / УЗИ' },
  },
  {
    id: 12,
    name: 'Приём терапевта',
    category: 'Консультации',
    price: 1800,
    duration: 20,
    position: 10,
    group: { id: 1, name: 'Врачи / Терапия' },
  },
  {
    id: 13,
    name: 'Акция. Массаж',
    category: 'Акции',
    price: 1500,
    duration: 40,
    group: { id: 4, name: 'Массаж' },
  },
  {
    id: 14,
    name: 'Массаж спины',
    category: 'Акции',
    price: 2700,
    duration: 60,
    position: 30,
    group: { id: 4, name: 'Массаж' },
  },
  {
    id: 15,
    name: 'Анализ крови',
    category: 'Лаборатория',
    price: 900,
    duration: 10,
    position: 15,
    group: { id: 5, name: 'Анализы / Кровь' },
  },
];

const transformedServices = transformServicesWithSubgroups(rawServices);
const ids = (list) => list.map((item) => item.id);

async function makeTempDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'teloiduh-stage2-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

async function makeSeededStore(t) {
  const directory = await makeTempDirectory(t);
  const cacheStore = new CacheStore({
    filePath: path.join(directory, 'services.json'),
  });
  const misClient = {
    fetchEventTypes: async () => rawServices,
  };
  await refreshServices({
    misClient,
    cacheStore,
    now: () => new Date(NOW),
  });
  return cacheStore;
}

function makeServicesApp(cacheStore) {
  return createApp({
    config: { originWhitelist: ['https://site.example'] },
    cacheStore,
    rateLimits: {
      general: { limit: 1000 },
      sensitive: { limit: 1000 },
    },
  });
}

describe('фильтры и структура услуг', () => {
  it('разбирает имя группы и строит slug как референс', () => {
    assert.deepEqual(parseGroupName(''), { group: null, subgroup: null });
    assert.deepEqual(parseGroupName('Диагностика'), {
      group: 'Диагностика',
      subgroup: null,
    });
    assert.deepEqual(parseGroupName(' Check-Up / УЗИ / Сердца '), {
      group: 'Check-Up',
      subgroup: 'УЗИ/Сердца',
    });
    assert.deepEqual(parseGroupName('Check-Up / УЗИ / Сердца / '), {
      group: 'Check-Up',
      subgroup: 'УЗИ/Сердца/',
    });
    assert.equal(generateSlug('Терапия'), 'terapiya');
    assert.equal(generateSlug('УЗИ / Сердца'), 'uzi-serdtsa');
    assert.equal(generateSlug('Check-Up 2'), 'check-up-2');
  });

  it('трансформирует только группы с подгруппой и сохраняет поля услуги', () => {
    assert.equal(transformedServices[0].group.name, 'Диагностика');
    assert.deepEqual(transformedServices[0].group.subgroup, {
      id: 'uzi',
      name: 'УЗИ',
    });
    assert.equal(transformedServices[0].price, 2500);
    assert.equal(transformedServices[0].duration, 30);
    assert.equal(transformedServices[2].group.subgroup.id, 'terapiya');
    assert.equal(transformedServices[3], rawServices[3]);

    const [multiLevel] = transformServicesWithSubgroups([
      { id: 20, name: 'Сервис', group: { id: 8, name: ' A / B / C ' } },
    ]);
    assert.equal(multiLevel.group.name, 'A');
    assert.deepEqual(multiLevel.group.subgroup, { id: 'b-c', name: 'B/C' });
  });

  it('строит иерархию, объединяя группы по имени и подгруппы по slug', () => {
    assert.deepEqual(buildGroupsHierarchy(transformedServices), [
      {
        id: 2,
        ids: [2, 3],
        name: 'Диагностика',
        hasSubgroups: true,
        servicesCount: 2,
        subgroups: [{ id: 'uzi', name: 'УЗИ', servicesCount: 2 }],
      },
      {
        id: 1,
        ids: [1],
        name: 'Врачи',
        hasSubgroups: true,
        servicesCount: 1,
        subgroups: [{ id: 'terapiya', name: 'Терапия', servicesCount: 1 }],
      },
      {
        id: 4,
        ids: [4],
        name: 'Массаж',
        hasSubgroups: false,
        servicesCount: 2,
      },
      {
        id: 5,
        ids: [5],
        name: 'Анализы',
        hasSubgroups: true,
        servicesCount: 1,
        subgroups: [{ id: 'krov', name: 'Кровь', servicesCount: 1 }],
      },
    ]);
  });

  it('фильтрует по id, group и subgroup по правилам референса', () => {
    assert.deepEqual(ids(filterServices(transformedServices, { id: '10, 12' }).list), [
      10, 12,
    ]);
    assert.deepEqual(ids(filterServices(transformedServices, { group: '2,4' }).list), [
      10, 13, 14,
    ]);
    assert.deepEqual(
      ids(filterServices(transformedServices, { group: ['2', '3'] }).list),
      [10, 11],
    );
    assert.deepEqual(
      ids(filterServices(transformedServices, { subgroup: 'uzi' }).list),
      [10, 11],
    );
    assert.deepEqual(
      ids(
        filterServices(transformedServices, {
          group: '999',
          subgroup: 'uzi',
        }).list,
      ),
      [10, 11],
    );
    assert.deepEqual(ids(filterServices(transformedServices, { subgroup: 'нет' }).list), []);
  });

  it('ищет и исключает по name, category и group.name без учёта регистра', () => {
    assert.deepEqual(ids(filterServices(transformedServices, { search: 'ДИАГНОСТ' }).list), [
      10, 11,
    ]);
    assert.deepEqual(ids(filterServices(transformedServices, { search: 'терапевт' }).list), [
      12,
    ]);
    assert.deepEqual(ids(filterServices(transformedServices, { search: 'акции' }).list), [
      13, 14,
    ]);
    assert.deepEqual(
      ids(filterServices(transformedServices, { exclude: 'массаж' }).list),
      [10, 11, 12, 15],
    );
    assert.deepEqual(
      ids(filterServices(transformedServices, { search: 'узи', exclude: 'брюшной' }).list),
      [10],
    );
  });

  it('сортирует по position и пагинирует с сохранением общего total', () => {
    assert.deepEqual(
      ids(filterServices(transformedServices, { sort: 'asc' }).list),
      [13, 11, 12, 15, 10, 14],
    );
    assert.deepEqual(
      ids(filterServices(transformedServices, { sort: 'desc' }).list),
      [14, 10, 15, 12, 11, 13],
    );
    assert.deepEqual(filterServices(transformedServices, { limit: '2', page: '2' }), {
      list: transformedServices.slice(2, 4),
      meta: { hasMore: true, limit: 2, page: 2, total: 6 },
    });
    assert.deepEqual(filterServices(transformedServices, { limit: '2', page: '3' }), {
      list: transformedServices.slice(4, 6),
      meta: { hasMore: false, limit: 2, page: 3, total: 6 },
    });
  });

  it('возвращает все услуги при пустых или нечисловых limit/page', () => {
    assert.deepEqual(filterServices(transformedServices, {}), {
      list: transformedServices,
      meta: { hasMore: false, limit: 6, page: 1, total: 6 },
    });
    for (const invalid of [
      { limit: 'abc', page: '-1' },
      { limit: '0', page: '0' },
      { limit: '1.5', page: '2.5' },
    ]) {
      const filtered = filterServices(transformedServices, invalid);
      assert.deepEqual(ids(filtered.list), [10, 11, 12, 13, 14, 15]);
      assert.equal(filtered.meta.page, 1);
    }
  });
});

describe('CacheStore: атомарность, блокировка и fallback', () => {
  it('создаёт вложенный каталог, читает отсутствующий кеш как null и не оставляет tmp', async (t) => {
    const directory = await makeTempDirectory(t);
    const nestedDirectory = path.join(directory, 'nested', 'cache');
    const cacheStore = new CacheStore({
      filePath: path.join(nestedDirectory, 'services.json'),
    });

    assert.equal(await cacheStore.read(), null);
    const cached = { eventTypes: [{ id: 1 }], lastUpdated: NOW };
    assert.deepEqual(await cacheStore.refresh(async () => cached), cached);
    assert.deepEqual(await cacheStore.read(), cached);
    assert.deepEqual(await fs.readdir(nestedDirectory), ['services.json']);
  });

  it('до rename файл остаётся прежним, после rename содержит новые данные', async (t) => {
    const directory = await makeTempDirectory(t);
    const filePath = path.join(directory, 'services.json');
    await fs.writeFile(filePath, JSON.stringify({ version: 1 }), 'utf8');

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

    const refreshing = cacheStore.refresh(async () => ({ version: 2 }));
    await renameStarted;

    assert.deepEqual(JSON.parse(await fs.readFile(filePath, 'utf8')), { version: 1 });
    const duringWrite = await fs.readdir(directory);
    assert.ok(duringWrite.some((name) => name.endsWith('.tmp')));

    releaseRename();
    await refreshing;
    assert.deepEqual(JSON.parse(await fs.readFile(filePath, 'utf8')), { version: 2 });
    assert.deepEqual(await fs.readdir(directory), ['services.json']);
  });

  it('при ошибке загрузчика сохраняет последний удачный кеш и снимает блокировку', async (t) => {
    const directory = await makeTempDirectory(t);
    const cacheStore = new CacheStore({
      filePath: path.join(directory, 'services.json'),
    });
    await cacheStore.refresh(async () => ({ marker: 'last-good' }));

    await assert.rejects(
      cacheStore.refresh(async () => {
        throw new Error('тестовая ошибка загрузчика');
      }),
      /тестовая ошибка загрузчика/,
    );
    assert.deepEqual(await cacheStore.read(), { marker: 'last-good' });
    assert.deepEqual(await fs.readdir(directory), ['services.json']);

    assert.deepEqual(
      await cacheStore.refresh(async () => ({ marker: 'recovered' })),
      { marker: 'recovered' },
    );
  });

  it('не запускает второй loader, пока идёт текущее обновление', async (t) => {
    const directory = await makeTempDirectory(t);
    const cacheStore = new CacheStore({
      filePath: path.join(directory, 'services.json'),
    });
    let calls = 0;
    let releaseLoader;
    const loaderGate = new Promise((resolve) => {
      releaseLoader = resolve;
    });
    t.after(() => releaseLoader());

    const first = cacheStore.refresh(async () => {
      calls += 1;
      await loaderGate;
      return { version: 1 };
    });
    const second = cacheStore.refresh(async () => {
      calls += 1;
      return { version: 2 };
    });

    assert.equal(first, second);
    assert.equal(calls, 1);
    releaseLoader();
    assert.deepEqual(await second, { version: 1 });

    assert.deepEqual(
      await cacheStore.refresh(async () => {
        calls += 1;
        return { version: 3 };
      }),
      { version: 3 },
    );
    assert.equal(calls, 2);
  });

  it('refreshServices сохраняет старый кеш при сбое МИС и обновляет его после восстановления', async (t) => {
    const directory = await makeTempDirectory(t);
    const cacheStore = new CacheStore({
      filePath: path.join(directory, 'services.json'),
    });
    let fail = false;
    const misClient = {
      async fetchEventTypes() {
        if (fail) throw new Error('тестовый сбой МИС');
        return rawServices;
      },
    };

    const first = await refreshServices({
      misClient,
      cacheStore,
      now: () => new Date(NOW),
    });
    assert.equal(first.totalRecords, 6);
    assert.equal(first.lastUpdated, NOW);
    assert.deepEqual(first.eventTypes, transformedServices);

    fail = true;
    await assert.rejects(
      refreshServices({ misClient, cacheStore }),
      /тестовый сбой МИС/,
    );
    assert.deepEqual(await cacheStore.read(), first);

    fail = false;
    const next = await refreshServices({
      misClient,
      cacheStore,
      now: () => new Date('2026-12-22T11:00:00.000Z'),
    });
    assert.equal(next.lastUpdated, '2026-12-22T11:00:00.000Z');
    assert.deepEqual(await cacheStore.read(), next);
  });
});

describe('маршруты услуг читают только JSON-кеш', () => {
  it('GET /api/eventTypeList возвращает весь кеш и метаданные', async (t) => {
    const cacheStore = await makeSeededStore(t);
    const app = makeServicesApp(cacheStore);

    const response = await request(app).get('/api/eventTypeList');
    assert.equal(response.status, 200);
    assert.equal(response.headers['x-powered-by'], undefined);
    assert.deepEqual(response.body, {
      status: 'success',
      data: {
        list: transformedServices,
        meta: { hasMore: false, limit: 6, page: 1, total: 6 },
        lastUpdated: NOW,
      },
    });
  });

  it('GET /api/getCachedServices применяет фильтры, сортировку и пагинацию', async (t) => {
    const app = makeServicesApp(await makeSeededStore(t));

    const response = await request(app)
      .get('/api/getCachedServices')
      .query({ search: 'узи', sort: 'desc', limit: 1, page: 2 });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      status: 'success',
      data: {
        list: [transformedServices[1]],
        meta: { hasMore: false, limit: 1, page: 2, total: 2 },
      },
    });
  });

  it('GET /api/getGroupsStructure строит иерархию из кеша', async (t) => {
    const app = makeServicesApp(await makeSeededStore(t));

    const response = await request(app).get('/api/getGroupsStructure');
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      status: 'success',
      data: {
        groups: buildGroupsHierarchy(transformedServices),
        lastUpdated: NOW,
      },
    });
  });

  it('возвращает безопасный 503 для всех трёх маршрутов, пока кеша нет', async (t) => {
    const directory = await makeTempDirectory(t);
    const cacheStore = new CacheStore({
      filePath: path.join(directory, 'services.json'),
    });
    const app = makeServicesApp(cacheStore);

    for (const url of [
      '/api/eventTypeList',
      '/api/getCachedServices',
      '/api/getGroupsStructure',
    ]) {
      const response = await request(app).get(url);
      assert.equal(response.status, 503, url);
      assert.deepEqual(
        response.body,
        {
          status: 'error',
          error: {
            type: 'cache_unavailable',
            message: 'Cached data is not available',
          },
        },
        url,
      );
    }
  });

  it('считает повреждённый кеш недоступным и не раскрывает детали', async (t) => {
    const directory = await makeTempDirectory(t);
    const cacheStore = new CacheStore({
      filePath: path.join(directory, 'services.json'),
    });
    const marker = 'private-cache-detail';
    await fs.writeFile(cacheStore.filePath, `{"broken": "${marker}"`, 'utf8');
    const app = makeServicesApp(cacheStore);

    const response = await request(app).get('/api/getCachedServices');
    assert.equal(response.status, 503);
    assert.equal(response.body.error.type, 'cache_unavailable');
    assert.equal(JSON.stringify(response.body).includes(marker), false);
  });
});
