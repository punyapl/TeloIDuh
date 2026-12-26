import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { MisClient, MisError } from '../src/misClient.js';
import {
  assertAllowedMisRequest,
  isAllowedMisRequest,
  MisPathNotAllowedError,
} from '../src/security.js';

const ORIGIN = 'https://site.example';
const TOKEN = 'unit-test-not-a-real-token';
const MIS_BASE_URL = 'https://mis.example/api/v2/entry';
const HIGH_LIMITS = {
  general: { limit: 1000 },
  sensitive: { limit: 1000 },
};

function makeSecurityApp({
  rateLimits = HIGH_LIMITS,
  originWhitelist = [ORIGIN, 'https://www.site.example'],
} = {}) {
  return createApp({
    config: { originWhitelist },
    cacheStore: {
      read: async () => ({ eventTypes: [], lastUpdated: null }),
    },
    rateLimits,
  });
}

describe('конфигурация окружения', () => {
  const baseEnv = () => ({
    PORT: '3100',
    MIS_API_BASE_URL: `${MIS_BASE_URL}/`,
    MIS_API_TOKEN: TOKEN,
    STRAPI_URL: 'https://strapi.example/',
    STRAPI_API_TOKEN: 'unit-test-strapi-token',
    STRAPI_WEBHOOK_SECRET: 'unit-test-webhook-secret',
    ORIGIN_WHITELIST: ` ${ORIGIN}/ , https://www.site.example `,
  });

  it('нормализует URL и origins, подставляет порт по умолчанию', () => {
    const config = loadConfig(baseEnv());
    assert.equal(config.port, 3100);
    assert.equal(config.host, '127.0.0.1');
    assert.equal(loadConfig({ ...baseEnv(), HOST: '0.0.0.0' }).host, '0.0.0.0');
    assert.equal(config.misApiBaseUrl, MIS_BASE_URL);
    assert.deepEqual(config.originWhitelist, [ORIGIN, 'https://www.site.example']);
    assert.equal(config.strapiUrl, 'https://strapi.example');

    const { PORT, ...withoutPort } = baseEnv();
    void PORT;
    assert.equal(loadConfig(withoutPort).port, 3000);
  });

  it('необязательные STRAPI_* можно не задавать на этапе 2', () => {
    const { STRAPI_URL, STRAPI_API_TOKEN, STRAPI_WEBHOOK_SECRET, ...env } = baseEnv();
    void STRAPI_URL;
    void STRAPI_API_TOKEN;
    void STRAPI_WEBHOOK_SECRET;
    const config = loadConfig(env);
    assert.equal(config.strapiUrl, null);
    assert.equal(config.strapiApiToken, null);
    assert.equal(config.strapiWebhookSecret, null);
  });

  it('падает с именем переменной, но не печатает значение секрета', () => {
    const token = 'very-private-token-value';
    assert.throws(
      () => loadConfig({ ...baseEnv(), MIS_API_TOKEN: '', OTHER: token }),
      (error) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /MIS_API_TOKEN/);
        assert.equal(error.message.includes(token), false);
        return true;
      },
    );
  });

  it('отклоняет небезопасные origins, URL с credentials и неверный порт', () => {
    for (const originWhitelist of [
      '',
      '*',
      'https://site.example/path',
      'ftp://site.example',
      'https://user:password@site.example',
      'https://site.example?source=x',
    ]) {
      assert.throws(
        () => loadConfig({ ...baseEnv(), ORIGIN_WHITELIST: originWhitelist }),
        ConfigError,
      );
    }
    for (const misApiBaseUrl of [
      'not-a-url',
      'ftp://mis.example/api',
      'https://user:password@mis.example/api',
      'https://mis.example/api?token=value',
      'https://mis.example/api#fragment',
    ]) {
      assert.throws(
        () => loadConfig({ ...baseEnv(), MIS_API_BASE_URL: misApiBaseUrl }),
        ConfigError,
      );
    }
    for (const PORT of ['0', '65536', '-1', '3.5', 'abc']) {
      assert.throws(() => loadConfig({ ...baseEnv(), PORT }), ConfigError);
    }
  });
});

describe('CORS', () => {
  it('разрешает whitelisted Origin и запросы без Origin', async () => {
    const app = makeSecurityApp();

    const allowed = await request(app)
      .get('/api/eventTypeList')
      .set('Origin', ORIGIN);
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers['access-control-allow-origin'], ORIGIN);
    assert.equal(allowed.headers['access-control-allow-credentials'], undefined);

    const serverRequest = await request(app).get('/api/eventTypeList');
    assert.equal(serverRequest.status, 200);
    assert.equal(serverRequest.headers['access-control-allow-origin'], undefined);
  });

  it('отклоняет чужой Origin безопасным 403 и не выдаёт ACAO', async () => {
    const app = makeSecurityApp();
    const denied = await request(app)
      .get('/api/eventTypeList')
      .set('Origin', 'https://evil.example');

    assert.equal(denied.status, 403);
    assert.equal(denied.headers['access-control-allow-origin'], undefined);
    assert.deepEqual(denied.body, {
      status: 'error',
      error: { type: 'origin_not_allowed', message: 'Origin not allowed' },
    });
  });

  it('обрабатывает preflight только для Origin из списка', async () => {
    const app = makeSecurityApp();
    const allowed = await request(app)
      .options('/api/getCachedServices')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'GET');
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers['access-control-allow-origin'], ORIGIN);

    const denied = await request(app)
      .options('/api/getCachedServices')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'GET');
    assert.equal(denied.status, 403);
    assert.equal(denied.headers['access-control-allow-origin'], undefined);
  });

  it('разрешает preflight предпросмотра с X-Preview-Secret для исходного сайта', async () => {
    const app = makeSecurityApp();
    const response = await request(app)
      .options('/api/preview/session')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'x-preview-secret');

    assert.equal(response.status, 204);
    assert.equal(response.headers['access-control-allow-origin'], ORIGIN);
    const allowedHeaders = String(
      response.headers['access-control-allow-headers'],
    )
      .toLowerCase()
      .split(',')
      .map((header) => header.trim());
    assert.ok(allowedHeaders.includes('x-preview-secret'));
    assert.ok(allowedHeaders.includes('content-type'));
  });
});

describe('rate limit и ограничение тела', () => {
  it('применяет общий лимит и возвращает безопасный 429', async () => {
    const app = makeSecurityApp({
      rateLimits: {
        general: { windowMs: 60_000, limit: 3 },
        sensitive: { windowMs: 60_000, limit: 100 },
      },
    });
    for (let index = 0; index < 3; index += 1) {
      const response = await request(app).get('/api/getGroupsStructure');
      assert.equal(response.status, 200);
    }

    const limited = await request(app).get('/api/getGroupsStructure');
    assert.equal(limited.status, 429);
    assert.deepEqual(limited.body, {
      status: 'error',
      error: { type: 'rate_limited', message: 'Too many requests' },
    });
    assert.ok(limited.headers.ratelimit);
  });

  it('различает клиентов по X-Forwarded-For, полученному от loopback-прокси', async () => {
    const app = makeSecurityApp({
      rateLimits: {
        general: { windowMs: 60_000, limit: 2 },
        sensitive: { windowMs: 60_000, limit: 100 },
      },
    });
    const fromFirstClient = () =>
      request(app)
        .get('/api/getGroupsStructure')
        .set('X-Forwarded-For', '203.0.113.10');

    for (let index = 0; index < 2; index += 1) {
      assert.equal((await fromFirstClient()).status, 200);
    }
    const limited = await fromFirstClient();
    assert.equal(limited.status, 429);
    assert.equal(limited.body.error.type, 'rate_limited');

    const fromSecondClient = await request(app)
      .get('/api/getGroupsStructure')
      .set('X-Forwarded-For', '203.0.113.11');
    assert.equal(fromSecondClient.status, 200);
  });

  it('применяет более строгий общий для этих путей лимит к /api/create', async () => {
    const app = makeSecurityApp({
      rateLimits: {
        general: { limit: 1000 },
        sensitive: { windowMs: 60_000, limit: 1 },
      },
    });
    const first = await request(app).post('/api/create').send({ event_type: 1 });
    assert.equal(first.status, 503);

    const second = await request(app).post('/api/create').send({ event_type: 1 });
    assert.equal(second.status, 429);
    assert.equal(second.body.error.type, 'rate_limited');
  });

  it('применяет более строгий лимит к /api/patient/lookup', async () => {
    const app = makeSecurityApp({
      rateLimits: {
        general: { limit: 1000 },
        sensitive: { windowMs: 60_000, limit: 1 },
      },
    });
    const first = await request(app)
      .post('/api/patient/lookup')
      .send({ phone: '79123456789' });
    assert.equal(first.status, 503);

    const second = await request(app)
      .post('/api/patient/lookup')
      .send({ phone: '79123456789' });
    assert.equal(second.status, 429);
    assert.equal(second.body.error.type, 'rate_limited');
  });

  it('применяет более строгий лимит к /api/webhooks/strapi', async () => {
    const app = makeSecurityApp({
      rateLimits: {
        general: { limit: 1000 },
        sensitive: { windowMs: 60_000, limit: 1 },
      },
    });
    const first = await request(app).post('/api/webhooks/strapi').send({});
    assert.equal(first.status, 401);
    assert.equal(first.body.error.type, 'invalid_webhook_secret');

    const second = await request(app).post('/api/webhooks/strapi').send({});
    assert.equal(second.status, 429);
    assert.equal(second.body.error.type, 'rate_limited');
  });

  it('отклоняет слишком большой JSON с 413 и не возвращает его содержимое', async () => {
    const app = makeSecurityApp();
    const marker = 'private-large-body-marker';
    const response = await request(app)
      .post('/api/create')
      .send({ padding: `${marker}${'x'.repeat(40 * 1024)}` });

    assert.equal(response.status, 413);
    assert.deepEqual(response.body, {
      status: 'error',
      error: { type: 'payload_too_large', message: 'Request body is too large' },
    });
    assert.equal(JSON.stringify(response.body).includes(marker), false);
  });

  it('отклоняет битый JSON с 400 и не цитирует тело запроса', async () => {
    const app = makeSecurityApp();
    const marker = 'private-malformed-body-marker';
    const response = await request(app)
      .post('/api/create')
      .set('Content-Type', 'application/json')
      .send(`{"note":"${marker}"`);

    assert.equal(response.status, 400);
    assert.deepEqual(response.body, {
      status: 'error',
      error: { type: 'invalid_json', message: 'Invalid JSON body' },
    });
    assert.equal(JSON.stringify(response.body).includes(marker), false);
  });
});

describe('маршруты записи без сервиса и отсутствие общего прокси', () => {
  const appointmentRoutes = [
    ['get', '/api/schedule?date_start=2026-12-23'],
    ['post', '/api/create'],
    ['post', '/api/patient/lookup'],
  ];

  for (const [method, url] of appointmentRoutes) {
    it(`${method.toUpperCase()} ${url} возвращает безопасный 503`, async () => {
      const app = makeSecurityApp();
      let pending = request(app)[method](url);
      if (method === 'post') pending = pending.send({});
      const response = await pending;

      assert.equal(response.status, 503);
      assert.deepEqual(response.body, {
        status: 'error',
        error: {
          type: 'service_unavailable',
          message: 'Appointment service is unavailable',
        },
      });
    });
  }

  it('без сервиса врачей маршруты специалистов возвращают безопасный 503', async () => {
    const app = makeSecurityApp();
    for (const url of [
      '/api/specialists',
      '/api/specialists?event_type=42',
      '/api/specialists/7',
    ]) {
      const response = await request(app).get(url);
      assert.equal(response.status, 503, url);
      assert.deepEqual(response.body, {
        status: 'error',
        error: {
          type: 'cache_unavailable',
          message: 'Cached data is not available',
        },
      });
    }

    const webhook = await request(app)
      .post('/api/webhooks/strapi')
      .send({ event: 'entry.publish' });
    assert.equal(webhook.status, 401);
    assert.equal(webhook.body.error.type, 'invalid_webhook_secret');
  });

  it('не открывает /searchPatient и неизвестные пути, не проксируя их в МИС', async () => {
    const app = makeSecurityApp();
    for (const url of [
      '/api/searchPatient?phone=private-phone-marker',
      '/api/unknown',
      '/eventTypeList',
      '/api/getCachedServices/extra',
    ]) {
      const response = await request(app).get(url);
      assert.equal(response.status, 404, url);
      assert.deepEqual(response.body, {
        status: 'error',
        error: { type: 'not_found', message: 'Route not found' },
      });
      assert.equal(JSON.stringify(response.body).includes('private-phone-marker'), false);
    }
  });
});

describe('whitelist и misClient', () => {
  it('разрешает только точные пары метода и пути из ТЗ', () => {
    const allowed = [
      ['GET', '/eventTypeList'],
      ['GET', '/specialists'],
      ['GET', '/schedule'],
      ['POST', '/create'],
      ['GET', '/searchPatient'],
    ];
    for (const [method, path] of allowed) {
      assert.equal(isAllowedMisRequest(method, path), true, `${method} ${path}`);
      assert.deepEqual(assertAllowedMisRequest(method.toLowerCase(), path), {
        method,
        path,
      });
    }

    const denied = [
      ['POST', '/eventTypeList'],
      ['POST', '/specialists'],
      ['POST', '/schedule'],
      ['GET', '/create'],
      ['DELETE', '/specialists'],
      ['GET', '/specialists/7'],
      ['GET', '/eventTypeList/'],
      ['GET', '/eventTypeList/extra'],
      ['GET', '/eventTypeList?limit=500'],
      ['GET', '/eventTypeList#fragment'],
      ['GET', '/eventTypeList/../create'],
      ['GET', '/eventTypeGroupList'],
      ['POST', '/webhooks/strapi'],
      ['GET', '//evil.example/eventTypeList'],
      ['GET', 'https://evil.example/eventTypeList'],
      ['GET', '/%65ventTypeList'],
      ['GET', '/eventTypeList%3Flimit%3D500'],
      ['GET', '/eventTypeList\\..\\create'],
      ['GET', '/searchPatient?phone=1'],
      ['toString', '/eventTypeList'],
      ['__proto__', '/eventTypeList'],
    ];
    for (const [method, path] of denied) {
      assert.equal(isAllowedMisRequest(method, path), false, `${method} ${path}`);
      assert.throws(() => assertAllowedMisRequest(method, path), MisPathNotAllowedError);
    }
  });

  it('не вызывает fetch для запрещённой пары и не ведёт общий прокси', async () => {
    let calls = 0;
    const client = new MisClient({
      baseUrl: MIS_BASE_URL,
      token: TOKEN,
      fetchImpl: async () => {
        calls += 1;
      },
      pageDelayMs: 0,
    });

    await assert.rejects(
      client.request('POST', '/eventTypeList'),
      MisPathNotAllowedError,
    );
    await assert.rejects(
      client.request('GET', '/specialists/7'),
      MisPathNotAllowedError,
    );
    assert.equal(calls, 0);
  });

  it('добавляет только серверный Authorization, Accept и контролируемый query', async () => {
    let seen;
    const fakeFetch = async (url, init) => {
      seen = { url, init };
      return new Response(
        JSON.stringify({ status: 'success', data: { list: [], meta: { hasMore: false } } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };
    const client = new MisClient({
      baseUrl: `${MIS_BASE_URL}/`,
      token: TOKEN,
      fetchImpl: fakeFetch,
      pageDelayMs: 0,
    });

    const payload = await client.request('GET', '/eventTypeList', {
      query: { limit: 500, page: 2 },
    });
    assert.equal(payload.status, 'success');
    assert.equal(
      seen.url.toString(),
      `${MIS_BASE_URL}/eventTypeList?limit=500&page=2`,
    );
    assert.equal(seen.init.method, 'GET');
    assert.deepEqual(seen.init.headers, {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/json',
    });
    assert.equal(seen.init.redirect, 'error');
    assert.ok(seen.init.signal instanceof AbortSignal);
    assert.equal(seen.init.body, undefined);
  });

  it('передаёт JSON body только в разрешённый POST /create', async () => {
    let seen;
    const client = new MisClient({
      baseUrl: MIS_BASE_URL,
      token: TOKEN,
      fetchImpl: async (url, init) => {
        seen = { url, init };
        return new Response(JSON.stringify({ status: 'success' }), { status: 200 });
      },
      pageDelayMs: 0,
    });

    await client.request('POST', '/create', {
      body: { event_type: 42, date: '2026-12-23' },
    });
    assert.equal(seen.url.toString(), `${MIS_BASE_URL}/create`);
    assert.equal(seen.init.method, 'POST');
    assert.equal(seen.init.headers['Content-Type'], 'application/json');
    assert.equal(
      seen.init.body,
      JSON.stringify({ event_type: 42, date: '2026-12-23' }),
    );
  });

  it('загружает все страницы eventTypeList и соблюдает паузу между ними', async () => {
    const seenPages = [];
    const delays = [];
    const pages = {
      1: [{ id: 1 }],
      2: [{ id: 2 }, { id: 3 }],
    };
    const client = new MisClient({
      baseUrl: MIS_BASE_URL,
      token: TOKEN,
      pageDelayMs: 25,
      sleep: async (delay) => {
        delays.push(delay);
      },
      fetchImpl: async (url) => {
        const page = Number(url.searchParams.get('page'));
        seenPages.push({
          page,
          limit: url.searchParams.get('limit'),
          path: url.pathname,
        });
        return new Response(
          JSON.stringify({
            status: 'success',
            data: { list: pages[page], meta: { hasMore: page < 2 } },
          }),
          { status: 200 },
        );
      },
    });

    const eventTypes = await client.fetchEventTypes();
    assert.deepEqual(eventTypes, [{ id: 1 }, { id: 2 }, { id: 3 }]);
    assert.deepEqual(seenPages, [
      { page: 1, limit: '500', path: '/api/v2/entry/eventTypeList' },
      { page: 2, limit: '500', path: '/api/v2/entry/eventTypeList' },
    ]);
    assert.deepEqual(delays, [25]);
  });

  it('отклоняет неожиданную оболочку ответа eventTypeList как MisError', async () => {
    const client = new MisClient({
      baseUrl: MIS_BASE_URL,
      token: TOKEN,
      pageDelayMs: 0,
      fetchImpl: async () =>
        new Response(JSON.stringify({ status: 'success', data: { list: 'oops' } }), {
          status: 200,
        }),
    });
    await assert.rejects(
      client.fetchEventTypes(),
      (error) => error instanceof MisError && error.code === 'mis_invalid_response',
    );
  });

  it('превращает сетевые ошибки, таймаут и ответ МИС в безопасные ошибки без секретов', async () => {
    const leakMarker = `${TOKEN}-upstream-private-body`;
    const makeClient = (fetchImpl, timeoutMs = 1000) =>
      new MisClient({
        baseUrl: MIS_BASE_URL,
        token: TOKEN,
        timeoutMs,
        fetchImpl,
        pageDelayMs: 0,
      });

    const expectSafeError = async (client, code) => {
      await assert.rejects(
        client.request('GET', '/eventTypeList'),
        (error) => {
          assert.ok(error instanceof MisError);
          assert.equal(error.code, code);
          assert.equal(error.message, 'MIS request failed');
          assert.equal(error.cause, undefined);
          assert.equal(JSON.stringify(error).includes(leakMarker), false);
          assert.equal(String(error.stack).includes(leakMarker), false);
          return true;
        },
      );
    };

    await expectSafeError(
      makeClient(async () => {
        throw new Error(`сеть: ${leakMarker}`);
      }),
      'mis_unavailable',
    );
    await expectSafeError(
      makeClient(async () =>
        new Response(JSON.stringify({ error: leakMarker }), { status: 500 }),
      ),
      'mis_upstream_error',
    );
    await expectSafeError(
      makeClient(async () => new Response(`not-json ${leakMarker}`, { status: 200 })),
      'mis_invalid_response',
    );
    await expectSafeError(
      makeClient(
        async (url, init) =>
          new Promise((resolve, reject) => {
            init.signal.addEventListener(
              'abort',
              () => reject(init.signal.reason),
              { once: true },
            );
          }),
        10,
      ),
      'mis_timeout',
    );
  });
});
