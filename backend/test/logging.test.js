import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { format } from 'node:util';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  AppointmentMisUnavailableError,
  AppointmentsService,
} from '../src/appointmentService.js';
import { AppointmentValidationError } from '../src/appointments.js';
import { MisClient, MisError } from '../src/misClient.js';

const ORIGIN = 'https://site.example';
const TOKEN = 'logging-unit-test-secret-token';
const HIGH_LIMITS = {
  general: { limit: 1000 },
  sensitive: { limit: 1000 },
};

function createCaptureLogger() {
  const entries = [];
  const write = (level) => (...args) => {
    entries.push({ level, text: format(...args) });
  };
  return {
    entries,
    logger: {
      info: write('info'),
      warn: write('warn'),
      error: write('error'),
    },
    text(level) {
      return entries
        .filter((entry) => !level || entry.level === level)
        .map((entry) => entry.text)
        .join('\n');
    },
  };
}

function nextTurn() {
  return new Promise((resolve) => setImmediate(resolve));
}

function makeLoggedApp({ logger, appointmentsService = null, specialistsService = null } = {}) {
  return createApp({
    config: { originWhitelist: [ORIGIN] },
    cacheStore: {
      read: async () => ({
        eventTypes: [
          { id: 10, name: 'УЗИ сердца', group: { id: 2, name: 'Диагностика' } },
        ],
        lastUpdated: null,
      }),
    },
    rateLimits: HIGH_LIMITS,
    appointmentsService,
    specialistsService,
    logger,
  });
}

describe('консольный HTTP-логгер', () => {
  it('пишет поступление запроса и ответ, не раскрывая чувствительный query', async () => {
    const capture = createCaptureLogger();
    const app = makeLoggedApp({ logger: capture.logger });
    const response = await request(app)
      .get('/api/getCachedServices')
      .query({ search: 'УЗИ', phone: 'private-phone-marker' });

    assert.equal(response.status, 200);
    await nextTurn();

    const info = capture.text('info');
    assert.match(info, /\[HTTP\] --> GET \/api\/getCachedServices\?search=/);
    assert.match(info, /phone=REDACTED/);
    assert.match(info, /\[HTTP\] <-- 200 GET \/api\/getCachedServices\?.* \d+\.\d ms/);
    assert.equal(info.includes('private-phone-marker'), false);
    assert.equal(capture.text('warn'), '');
    assert.equal(capture.text('error'), '');
  });

  it('для 4xx и 502 печатает тело ответа и причину с диагностикой МИС', async () => {
    const capture = createCaptureLogger();
    let calls = 0;
    const appointmentsService = {
      async getSchedule() {
        calls += 1;
        if (calls === 1) throw new AppointmentValidationError();
        throw new AppointmentMisUnavailableError({
          name: 'MisError',
          code: 'mis_upstream_error',
          httpStatus: 503,
        });
      },
    };
    const app = makeLoggedApp({
      logger: capture.logger,
      appointmentsService,
    });

    const invalid = await request(app)
      .get('/api/schedule')
      .query({ event_type: '10', specialist: '20' });
    const unavailable = await request(app)
      .get('/api/schedule')
      .query({ event_type: '10', specialist: '20' });
    await nextTurn();

    assert.equal(invalid.status, 400);
    assert.equal(unavailable.status, 502);
    assert.deepEqual(unavailable.body, {
      status: 'error',
      error: { type: 'mis_unavailable', message: 'MIS is unavailable' },
    });

    const warnings = capture.text('warn');
    assert.match(warnings, /\[HTTP\] <-- 400 GET \/api\/schedule\?event_type=10&specialist=20/);
    assert.match(warnings, /\[HTTP\] response:/);
    assert.match(warnings, /invalid_request/);
    assert.match(warnings, /AppointmentValidationError/);

    const errors = capture.text('error');
    assert.match(errors, /\[HTTP\] <-- 502 GET \/api\/schedule\?event_type=10&specialist=20/);
    assert.match(errors, /\[HTTP\] response:/);
    assert.match(errors, /mis_unavailable/);
    assert.match(errors, /\[HTTP\] cause:/);
    assert.match(errors, /AppointmentMisUnavailableError/);
    assert.match(errors, /mis_upstream_error/);
    assert.match(errors, /httpStatus: 503/);
  });

  it('для необработанной 500 печатает сообщение и стек причины', async () => {
    const capture = createCaptureLogger();
    const app = makeLoggedApp({
      logger: capture.logger,
      specialistsService: {
        async getGlobalSpecialists() {
          throw new Error('boom-private-marker');
        },
      },
    });

    const response = await request(app).get('/api/specialists');
    await nextTurn();
    assert.equal(response.status, 500);
    assert.deepEqual(response.body, {
      status: 'error',
      error: { type: 'internal_error', message: 'Internal server error' },
    });
    const errors = capture.text('error');
    assert.match(errors, /\[HTTP\] <-- 500 GET \/api\/specialists/);
    assert.match(errors, /boom-private-marker/);
    assert.match(errors, /stack:/);
  });
});

describe('диагностика исходящих запросов МИС', () => {
  it('при HTTP-ошибке МИС печатает статус, query, ответ и причину без токена', async () => {
    const capture = createCaptureLogger();
    const client = new MisClient({
      baseUrl: 'https://mis.example/api/v2/entry',
      token: TOKEN,
      pageDelayMs: 0,
      logger: capture.logger,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            status: 'error',
            error: { type: 'maintenance', message: 'Сервис временно недоступен' },
            requestId: 'request-42',
          }),
          { status: 503, headers: { 'content-type': 'application/json' } },
        ),
    });

    await assert.rejects(
      client.request('GET', '/schedule', {
        query: {
          event_type: 10,
          specialist: 20,
          date_start: '2026-12-24',
        },
      }),
      (error) =>
        error instanceof MisError &&
        error.code === 'mis_upstream_error' &&
        error.httpStatus === 503,
    );

    const errors = capture.text('error');
    assert.match(errors, /\[MIS\] GET \/schedule -> 503 \(mis_upstream_error\)/);
    assert.match(errors, /query:/);
    assert.match(errors, /event_type: 10/);
    assert.match(errors, /response:/);
    assert.match(errors, /maintenance/);
    assert.match(errors, /Сервис временно недоступен/);
    assert.match(errors, /requestId: 'request-42'/);
    assert.match(errors, /cause:/);
    assert.match(errors, /MIS returned HTTP 503/);
    assert.equal(errors.includes(TOKEN), false);
    assert.equal(errors.includes('Authorization'), false);
  });

  it('при 200 с неверной схемой расписания печатает фактический ответ МИС', async () => {
    const capture = createCaptureLogger();
    const misClient = new MisClient({
      baseUrl: 'https://mis.example/api/v2/entry',
      token: TOKEN,
      pageDelayMs: 0,
      logger: capture.logger,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ status: 'ok', data: { list: null } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });
    const service = new AppointmentsService({ misClient, logger: capture.logger });

    await assert.rejects(
      service.getSchedule({ event_type: '10', specialist: '20' }),
      (error) =>
        error instanceof AppointmentMisUnavailableError &&
        error.code === 'mis_unavailable',
    );

    const errors = capture.text('error');
    assert.match(errors, /\[MIS\] GET \/schedule -> 200 \(mis_invalid_response\)/);
    assert.match(errors, /response:/);
    assert.match(errors, /status: 'ok'/);
    assert.match(errors, /list: null/);
    assert.match(errors, /AppointmentMisResponseError/);
  });

  it('не выводит ФИО, телефон пациента и текст чувствительного ответа /create', async () => {
    const capture = createCaptureLogger();
    const phone = '+7 (912) 345-67-89';
    const normalizedPhone = '79123456789';
    const lastname = 'Уникальный';
    const client = new MisClient({
      baseUrl: 'https://mis.example/api/v2/entry',
      token: TOKEN,
      pageDelayMs: 0,
      logger: capture.logger,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            status: 'error',
            error: {
              type: 'duplicate_patient',
              code: 'patient_exists',
              message: `Пациент ${lastname} ${phone} уже существует`,
            },
            data: {
              lastname,
              firstname: 'УникальноеИмя',
              fio: `${lastname} УникальноеИмя`,
              phone,
            },
          }),
          { status: 409, headers: { 'content-type': 'application/json' } },
        ),
    });

    await assert.rejects(
      client.request('POST', '/create', {
        body: {
          event: {
            event_type: 10,
            specialist: 20,
            date: '2026-12-24',
            time_start: '10:30',
          },
          client: {
            lastname,
            firstname: 'УникальноеИмя',
            phone: normalizedPhone,
          },
        },
      }),
      (error) => error instanceof MisError && error.httpStatus === 409,
    );

    const errors = capture.text('error');
    assert.match(errors, /duplicate_patient/);
    assert.match(errors, /patient_exists/);
    assert.match(errors, /\[REDACTED\]/);
    for (const privateValue of [
      TOKEN,
      phone,
      normalizedPhone,
      lastname,
      'УникальноеИмя',
      'Пациент Уникальный',
    ]) {
      assert.equal(errors.includes(privateValue), false, privateValue);
    }
  });

  it('при сетевой ошибке МИС печатает причину и отсутствие ответа', async () => {
    const capture = createCaptureLogger();
    const client = new MisClient({
      baseUrl: 'https://mis.example/api/v2/entry',
      token: TOKEN,
      pageDelayMs: 0,
      logger: capture.logger,
      fetchImpl: async () => {
        throw new TypeError('fetch failed: private network cause');
      },
    });

    await assert.rejects(
      client.request('GET', '/schedule', { query: { specialist: 20 } }),
      (error) => error instanceof MisError && error.code === 'mis_unavailable',
    );
    const errors = capture.text('error');
    assert.match(errors, /\[MIS\] GET \/schedule -> нет ответа \(mis_unavailable\)/);
    assert.match(errors, /response: \[нет ответа от МИС\]/);
    assert.match(errors, /TypeError/);
    assert.match(errors, /fetch failed: private network cause/);
    assert.equal(errors.includes(TOKEN), false);
  });
});
