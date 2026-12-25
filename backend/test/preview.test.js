import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { StrapiClient } from '../src/strapiClient.js';

const ORIGIN = 'https://site.example';
const PREVIEW_SECRET = 'unit-test-preview-secret';
const HIGH_LIMITS = {
  general: { limit: 1000 },
  sensitive: { limit: 1000 },
};

function makePreviewApp({ previewClient, secret = PREVIEW_SECRET } = {}) {
  const state = {
    calls: [],
    documentCalls: [],
    fail: false,
  };
  const client = previewClient ?? {
    async fetchPreviewSpecialists(query) {
      state.calls.push(query);
      if (state.fail) throw new Error('private-preview-upstream-marker');
      return {
        data: [
          {
            id: 1,
            misId: '10',
            fullName: 'Черновик врача',
            publishedAt: null,
          },
        ],
        meta: { pagination: { start: 0, limit: 20, total: 1 } },
      };
    },
    async fetchPreviewDocument(contentType, slug) {
      state.documentCalls.push({ contentType, slug });
      if (state.fail) throw new Error('private-preview-upstream-marker');
      return {
        data: [{ id: 1, slug, title: 'Черновик материала' }],
        meta: {},
      };
    },
  };
  const app = createApp({
    config: { originWhitelist: [ORIGIN], previewSecret: secret },
    cacheStore: { read: async () => ({ eventTypes: [], lastUpdated: null }) },
    rateLimits: HIGH_LIMITS,
    previewClient: client,
  });
  return { app, state };
}

describe('защищённый предпросмотр специалистов', () => {
  it('не отдаёт черновики без секрета или с неверным секретом', async () => {
    const { app, state } = makePreviewApp();

    for (const path of ['/api/preview/session', '/api/preview/specialists']) {
      const missing = await request(app).get(path);
      assert.equal(missing.status, 401);
      assert.equal(missing.body.error.type, 'invalid_preview_secret');

      const wrong = await request(app)
        .get(path)
        .set('X-Preview-Secret', `${PREVIEW_SECRET}-wrong`);
      assert.equal(wrong.status, 401);
      assert.equal(wrong.body.error.type, 'invalid_preview_secret');
    }

    assert.deepEqual(state.calls, []);
  });

  it('проверяет секрет и отдаёт черновик только через разрешённые параметры', async () => {
    const { app, state } = makePreviewApp();

    const session = await request(app)
      .get('/api/preview/session')
      .set('X-Preview-Secret', PREVIEW_SECRET);
    assert.equal(session.status, 200);
    assert.deepEqual(session.body, {
      status: 'success',
      data: { preview: true },
    });

    const response = await request(app)
      .get('/api/preview/specialists')
      .query({
        limit: '2',
        offset: '3',
        search: 'Иван',
        slug: 'ivanov',
        misId: '10',
      })
      .set('X-Preview-Secret', PREVIEW_SECRET);

    assert.equal(response.status, 200);
    assert.equal(response.body.data[0].fullName, 'Черновик врача');
    assert.deepEqual(state.calls, [
      {
        limit: 2,
        offset: 3,
        search: 'Иван',
        slug: 'ivanov',
        misId: '10',
      },
    ]);
  });

  it('отклоняет status=draft, неизвестные и некорректные параметры до чтения Strapi', async () => {
    const { app, state } = makePreviewApp();
    const invalidQueries = [
      { status: 'draft' },
      { 'filters[slug][$eq]': 'ivanov' },
      { limit: '0' },
      { limit: '101' },
      { offset: '-1' },
      { search: '' },
      { search: 'x'.repeat(101) },
      { slug: ['a', 'b'] },
    ];

    for (const query of invalidQueries) {
      const response = await request(app)
        .get('/api/preview/specialists')
        .query(query)
        .set('X-Preview-Secret', PREVIEW_SECRET);
      assert.equal(response.status, 400, JSON.stringify(query));
      assert.equal(response.body.error.type, 'invalid_preview_query');
    }
    assert.deepEqual(state.calls, []);
  });

  it('не раскрывает детали сбоя Strapi и отключается без настроенного секрета', async () => {
    const { app, state } = makePreviewApp();
    state.fail = true;

    const failed = await request(app)
      .get('/api/preview/specialists')
      .set('X-Preview-Secret', PREVIEW_SECRET);
    assert.equal(failed.status, 502);
    assert.deepEqual(failed.body, {
      status: 'error',
      error: {
        type: 'preview_upstream_unavailable',
        message: 'Preview source is unavailable',
      },
    });
    assert.equal(
      JSON.stringify(failed.body).includes('private-preview-upstream-marker'),
      false,
    );

    const disabled = makePreviewApp({ secret: '' });
    const response = await request(disabled.app)
      .get('/api/preview/specialists')
      .set('X-Preview-Secret', PREVIEW_SECRET);
    assert.equal(response.status, 503);
    assert.equal(response.body.error.type, 'preview_unavailable');
  });

  it('разрешает CORS-заголовок предпросмотра только для whitelisted origin', async () => {
    const { app } = makePreviewApp();
    const allowed = await request(app)
      .options('/api/preview/specialists')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'X-Preview-Secret');

    assert.equal(allowed.status, 204);
    assert.match(
      allowed.headers['access-control-allow-headers'],
      /X-Preview-Secret/i,
    );
  });

  it('отдаёт черновики новостей, акций и вакансий только с секретом и только по slug', async () => {
    const { app, state } = makePreviewApp();

    for (const contentType of ['news-articles', 'promotions', 'vacancies']) {
      const forbidden = await request(app)
        .get(`/api/preview/${contentType}`)
        .query({ slug: 'draft-slug' });
      assert.equal(forbidden.status, 401);

      const invalidQueries = [
        {},
        { slug: '' },
        { slug: 'draft-slug', status: 'draft' },
        { slug: 'draft-slug', populate: '*' },
      ];
      for (const query of invalidQueries) {
        const invalid = await request(app)
          .get(`/api/preview/${contentType}`)
          .query(query)
          .set('X-Preview-Secret', PREVIEW_SECRET);
        assert.equal(invalid.status, 400, `${contentType} ${JSON.stringify(query)}`);
      }

      const success = await request(app)
        .get(`/api/preview/${contentType}`)
        .query({ slug: 'draft-slug' })
        .set('X-Preview-Secret', PREVIEW_SECRET);
      assert.equal(success.status, 200);
      assert.equal(success.body.data[0].slug, 'draft-slug');
    }

    assert.deepEqual(state.documentCalls, [
      { contentType: 'news-articles', slug: 'draft-slug' },
      { contentType: 'promotions', slug: 'draft-slug' },
      { contentType: 'vacancies', slug: 'draft-slug' },
    ]);
  });

  it('не открывает через preview-прокси другие коллекции Strapi', async () => {
    const { app, state } = makePreviewApp();
    for (const contentType of ['users', 'specialists/slug', 'upload/files']) {
      const response = await request(app)
        .get(`/api/preview/${contentType}`)
        .query({ slug: 'draft-slug' })
        .set('X-Preview-Secret', PREVIEW_SECRET);
      assert.equal(response.status, 404, contentType);
    }
    assert.deepEqual(state.documentCalls, []);
  });

  it('StrapiClient читает черновики серверным токеном с фиксированным набором полей', async () => {
    const calls = [];
    const client = new StrapiClient({
      baseUrl: 'https://strapi.example',
      token: 'unit-test-server-strapi-token',
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return new Response(
          JSON.stringify({
            data: [{ id: 1, misId: '10', fullName: 'Черновик врача' }],
            meta: { pagination: { start: 0, limit: 2, total: 1 } },
          }),
          { status: 200 },
        );
      },
    });

    const payload = await client.fetchPreviewSpecialists({
      limit: 2,
      offset: 3,
      search: 'Иван',
      slug: 'ivanov',
      misId: '10',
    });

    assert.equal(payload.data[0].fullName, 'Черновик врача');
    assert.equal(calls.length, 1);
    const { url, init } = calls[0];
    assert.equal(url.origin, 'https://strapi.example');
    assert.equal(url.pathname, '/api/specialists');
    assert.equal(url.searchParams.get('status'), 'draft');
    assert.equal(url.searchParams.get('pagination[start]'), '3');
    assert.equal(url.searchParams.get('pagination[limit]'), '2');
    assert.equal(url.searchParams.get('filters[fullName][$containsi]'), 'Иван');
    assert.equal(url.searchParams.get('filters[slug][$eq]'), 'ivanov');
    assert.equal(url.searchParams.get('filters[misId][$eq]'), '10');
    assert.deepEqual(
      ['0', '1', '2', '3'].map((index) =>
        url.searchParams.get(`populate[${index}]`),
      ),
      ['photo', 'specialties', 'documents', 'accreditations'],
    );
    assert.equal(
      init.headers.Authorization,
      'Bearer unit-test-server-strapi-token',
    );
    assert.equal(init.redirect, 'error');
  });

  it('StrapiClient читает черновик материала по slug с фиксированным populate', async () => {
    const calls = [];
    const client = new StrapiClient({
      baseUrl: 'https://strapi.example',
      token: 'unit-test-server-strapi-token',
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return new Response(
          JSON.stringify({
            data: [{ id: 7, slug: 'draft-slug', title: 'Черновик новости' }],
            meta: {},
          }),
          { status: 200 },
        );
      },
    });

    const payload = await client.fetchPreviewDocument('news-articles', 'draft-slug');

    assert.equal(payload.data[0].title, 'Черновик новости');
    const { url, init } = calls[0];
    assert.equal(url.pathname, '/api/news-articles');
    assert.equal(url.searchParams.get('status'), 'draft');
    assert.equal(url.searchParams.get('filters[slug][$eq]'), 'draft-slug');
    assert.equal(url.searchParams.get('populate'), '*');
    assert.equal(url.searchParams.get('pagination[limit]'), '1');
    assert.equal(
      init.headers.Authorization,
      'Bearer unit-test-server-strapi-token',
    );
    await assert.rejects(client.fetchPreviewDocument('users', 'admin'), TypeError);
  });
});

describe('конфигурация предпросмотра и серверного токена', () => {
  const baseEnv = () => ({
    MIS_API_BASE_URL: 'https://mis.example/api/v2/entry',
    MIS_API_TOKEN: 'unit-test-token',
    ORIGIN_WHITELIST: ORIGIN,
  });

  it('читает PREVIEW_SECRET и не требует его для работы каталога', () => {
    assert.equal(loadConfig(baseEnv()).previewSecret, null);
    assert.equal(
      loadConfig({ ...baseEnv(), PREVIEW_SECRET: PREVIEW_SECRET }).previewSecret,
      PREVIEW_SECRET,
    );
  });

  it('требует STRAPI_API_TOKEN при включённом Strapi после закрытия публичного чтения', () => {
    assert.throws(
      () =>
        loadConfig({
          ...baseEnv(),
          STRAPI_URL: 'https://strapi.example',
        }),
      (error) =>
        error instanceof ConfigError &&
        error.message.includes('STRAPI_API_TOKEN'),
    );
    assert.equal(
      loadConfig({
        ...baseEnv(),
        STRAPI_URL: 'https://strapi.example',
        STRAPI_API_TOKEN: 'unit-test-strapi-token',
      }).strapiApiToken,
      'unit-test-strapi-token',
    );
  });
});
