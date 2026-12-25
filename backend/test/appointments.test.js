import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import request from 'supertest';
import { AppointmentMisUnavailableError, AppointmentsService } from '../src/appointmentService.js';
import {
  AppointmentValidationError,
  normalizePhone,
  parseCreateAppointmentRequest,
  parsePatientLookupRequest,
} from '../src/appointments.js';
import { createApp } from '../src/app.js';

const ORIGIN = 'https://site.example';
const HIGH_LIMITS = {
  general: { limit: 1000 },
  sensitive: { limit: 1000 },
};

const SAFE_MIS_ERROR = {
  status: 'error',
  error: { type: 'mis_unavailable', message: 'MIS is unavailable' },
};

const SAFE_VALIDATION_ERROR = {
  status: 'error',
  error: { type: 'invalid_request', message: 'Invalid request' },
};

const SAFE_PATIENT_NOT_FOUND = {
  status: 'error',
  error: { type: 'patient_not_found', message: 'Patient is not found' },
};

const foundPatient = () => ({
  status: 'success',
  data: {
    id: 321,
    lastname: 'ИВАНОВ',
    firstname: 'Пётр',
    middlename: 'Сергеевич',
    birthday: '1980-05-06',
  },
});

const validRequest = () => ({
  event: {
    event_type: 10,
    specialist: 20,
    date: '2026-12-24',
    time_start: '10:30',
  },
  client: {
    lastname: ' Иванов ',
    firstname: ' Иван ',
    phone: '+7 (912) 345-67-89',
  },
  comment: '  Консультация  ',
});

const notFoundPatient = () => ({
  status: 'success',
  data: { message: 'Пациент не найден' },
});

const createdResponse = () => ({
  status: 'success',
  data: {
    status: 'success',
    message: 'Запись успешно создана',
    event: {
      date: '2026-12-24',
      time_start: '10:30',
      time_end: '11:00',
      specialist: 'Врач-маркер',
      fio: 'Пациент-маркер',
      phone: '+79123456789',
    },
  },
});

function makeAppointmentsApp() {
  const state = {
    calls: [],
    searchPayload: notFoundPatient(),
    createPayload: createdResponse(),
    schedulePayload: {
      status: 'success',
      data: {
        list: {
          '2026-12-24': [{ start: '10:30', end: '11:00', specialist: 20 }],
        },
      },
    },
    failPath: null,
  };
  const misClient = {
    async request(method, path, options = {}) {
      state.calls.push({
        method,
        path,
        query: options.query,
        body: options.body,
      });
      if (state.failPath === path) {
        throw new Error('private-upstream-marker');
      }
      if (path === '/searchPatient') return state.searchPayload;
      if (path === '/create') return state.createPayload;
      if (path === '/schedule') return state.schedulePayload;
      throw new Error('unexpected path');
    },
  };
  const service = new AppointmentsService({ misClient });
  const app = createApp({
    config: { originWhitelist: [ORIGIN] },
    cacheStore: { read: async () => ({ eventTypes: [], lastUpdated: null }) },
    rateLimits: HIGH_LIMITS,
    appointmentsService: service,
  });
  return { app, state, service };
}

describe('валидация и нормализация заявки', () => {
  it('нормализует российские номера и отклоняет мусор', () => {
    assert.equal(normalizePhone('+7 (912) 345-67-89'), '79123456789');
    assert.equal(normalizePhone('8 912 345 67 89'), '79123456789');
    assert.equal(normalizePhone('9123456789'), '79123456789');
    for (const phone of [
      '',
      '+7 (912) 345-67-8',
      '+7 (912) 345-67-890',
      '+7 abc 345-67-89',
      '79123\n456789',
      null,
    ]) {
      assert.throws(() => normalizePhone(phone), AppointmentValidationError);
    }
  });

  it('оставляет в теле только документированные поля и не принимает client.id', () => {
    const normalized = parseCreateAppointmentRequest(validRequest());
    assert.deepEqual(normalized, {
      event: {
        event_type: 10,
        specialist: 20,
        date: '2026-12-24',
        time_start: '10:30',
      },
      client: {
        lastname: 'Иванов',
        firstname: 'Иван',
        phone: '79123456789',
      },
      comment: 'Консультация',
    });

    const withoutComment = validRequest();
    delete withoutComment.comment;
    assert.equal(
      Object.prototype.hasOwnProperty.call(
        parseCreateAppointmentRequest(withoutComment),
        'comment',
      ),
      false,
    );
  });

  it('отклоняет лишние поля, неверные типы, даты, время и слишком длинные строки', () => {
    const invalidRequests = [
      null,
      [],
      {},
      { ...validRequest(), extra: true },
      { ...validRequest(), event: undefined },
      { ...validRequest(), client: undefined },
      { ...validRequest(), event: { ...validRequest().event, extra: 1 } },
      { ...validRequest(), event: { ...validRequest().event, event_type: '10' } },
      { ...validRequest(), event: { ...validRequest().event, event_type: 0 } },
      { ...validRequest(), event: { ...validRequest().event, specialist: 1.5 } },
      { ...validRequest(), event: { ...validRequest().event, date: '2026-02-30' } },
      { ...validRequest(), event: { ...validRequest().event, time_start: '24:00' } },
      { ...validRequest(), event: { ...validRequest().event, time_start: '10:30:00' } },
      { ...validRequest(), client: { ...validRequest().client, extra: 'x' } },
      { ...validRequest(), client: { ...validRequest().client, id: 999 } },
      { ...validRequest(), client: { ...validRequest().client, lastname: '   ' } },
      { ...validRequest(), client: { ...validRequest().client, firstname: 'Иван\nПётр' } },
      { ...validRequest(), client: { ...validRequest().client, lastname: 'а'.repeat(101) } },
      { ...validRequest(), client: { ...validRequest().client, phone: undefined } },
      { ...validRequest(), client: { ...validRequest().client, birthday: '01.01.1990' } },
      { ...validRequest(), comment: 42 },
      { ...validRequest(), comment: 'x'.repeat(1001) },
      { ...validRequest(), existingPatient: false },
      { ...validRequest(), existingPatient: 'true' },
      { ...validRequest(), existingPatient: true },
      {
        ...validRequest(),
        existingPatient: true,
        client: { phone: '+7 (912) 345-67-89', lastname: 'Иванов' },
      },
      { ...validRequest(), existingPatient: true, client: {} },
      {
        ...validRequest(),
        existingPatient: true,
        client: { phone: 'private-phone-marker' },
      },
    ];

    for (const payload of invalidRequests) {
      assert.throws(
        () => parseCreateAppointmentRequest(payload),
        AppointmentValidationError,
      );
    }
  });

  it('принимает существующего пациента с одним телефоном в client', () => {
    const payload = validRequest();
    payload.existingPatient = true;
    payload.client = { phone: '+7 (912) 345-67-89' };

    assert.deepEqual(parseCreateAppointmentRequest(payload), {
      event: {
        event_type: 10,
        specialist: 20,
        date: '2026-12-24',
        time_start: '10:30',
      },
      client: { phone: '79123456789' },
      existingPatient: true,
      comment: 'Консультация',
    });
  });

  it('валидирует и нормализует тело поиска пациента', () => {
    assert.deepEqual(parsePatientLookupRequest({ phone: '8 912 345-67-89' }), {
      phone: '79123456789',
    });
    for (const payload of [
      null,
      [],
      {},
      { phone: 'private-phone-marker' },
      { phone: '+7 (912) 345-67-89', lastname: 'private-name-marker' },
    ]) {
      assert.throws(
        () => parsePatientLookupRequest(payload),
        AppointmentValidationError,
      );
    }
  });
});

describe('GET /api/schedule', () => {
  it('возвращает пустой успешный ответ сервиса, если МИС прислала data.list: []', async () => {
    const { state, service } = makeAppointmentsApp();
    state.schedulePayload = { status: 'success', data: { list: [] } };

    const payload = await service.getSchedule({ event_type: '10', specialist: '20' });

    assert.deepEqual(payload, {
      status: 'success',
      data: { list: {} },
    });
    assert.deepEqual(state.calls[0], {
      method: 'GET',
      path: '/schedule',
      query: { event_type: 10, specialist: 20 },
      body: undefined,
    });
  });

  it('передаёт только разрешённые параметры в МИС и не кеширует расписание', async () => {
    const { app, state } = makeAppointmentsApp();
    const query = {
      event_type: '10',
      specialist: '20',
      date_start: '2026-12-24',
      date_end: '2026-12-25',
    };

    const first = await request(app).get('/api/schedule').query(query);
    const second = await request(app).get('/api/schedule').query(query);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.deepEqual(first.body, state.schedulePayload);
    assert.deepEqual(second.body, state.schedulePayload);
    assert.equal(state.calls.length, 2);
    assert.deepEqual(state.calls[0], {
      method: 'GET',
      path: '/schedule',
      query: {
        event_type: 10,
        specialist: 20,
        date_start: '2026-12-24',
        date_end: '2026-12-25',
      },
      body: undefined,
    });
  });

  it('отклоняет неверные и лишние query-параметры без обращения в МИС', async () => {
    const { app, state } = makeAppointmentsApp();
    const invalidQueries = [
      { event_type: 'abc' },
      { event_type: '0' },
      { event_type: '1.5' },
      { event_type: '' },
      { specialist: '-1' },
      { specialist: ['20', '21'] },
      { date_start: '2026-02-30' },
      { date_end: '24.12.2026' },
      { date_start: '2026-12-25', date_end: '2026-12-24' },
      { event_type: '10', unknown: 'private-query-marker' },
    ];

    for (const query of invalidQueries) {
      const response = await request(app).get('/api/schedule').query(query);
      assert.equal(response.status, 400, JSON.stringify(query));
      assert.deepEqual(response.body, SAFE_VALIDATION_ERROR);
      assert.equal(JSON.stringify(response.body).includes('private-query-marker'), false);
    }
    assert.deepEqual(state.calls, []);
  });

  it('возвращает 200 без слотов, если МИС прислала data.list: []', async () => {
    const { app, state } = makeAppointmentsApp();
    state.schedulePayload = { status: 'success', data: { list: [] } };

    const response = await request(app)
      .get('/api/schedule')
      .query({ event_type: '10', specialist: '20' });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      status: 'success',
      data: { list: {} },
    });
  });

  it('превращает ошибки и неожиданный ответ МИС в общую безопасную 502', async () => {
    const { app, state } = makeAppointmentsApp();
    state.failPath = '/schedule';
    const failed = await request(app)
      .get('/api/schedule')
      .query({ event_type: '10', specialist: '20' });
    assert.equal(failed.status, 502);
    assert.deepEqual(failed.body, SAFE_MIS_ERROR);
    assert.equal(JSON.stringify(failed.body).includes('private-upstream-marker'), false);

    state.failPath = null;
    for (const list of [
      null,
      'oops',
      [{ start: '10:30', end: '11:00' }],
    ]) {
      state.schedulePayload = { status: 'success', data: { list } };
      const malformed = await request(app)
        .get('/api/schedule')
        .query({ event_type: '10', specialist: '20' });
      assert.equal(malformed.status, 502, JSON.stringify(list));
      assert.deepEqual(malformed.body, SAFE_MIS_ERROR);
    }
  });
});

describe('POST /api/create', () => {
  it('ищет пациента внутри прокси, нормализует телефон и не возвращает ПДн МИС', async () => {
    const { app, state } = makeAppointmentsApp();
    const response = await request(app).post('/api/create').send(validRequest());

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      status: 'success',
      data: {
        status: 'success',
        message: 'Запись успешно создана',
        event: {
          date: '2026-12-24',
          time_start: '10:30',
          time_end: '11:00',
        },
      },
    });
    assert.deepEqual(state.calls, [
      {
        method: 'GET',
        path: '/searchPatient',
        query: { phone: '79123456789' },
        body: undefined,
      },
      {
        method: 'POST',
        path: '/create',
        query: undefined,
        body: {
          event: {
            event_type: 10,
            specialist: 20,
            date: '2026-12-24',
            time_start: '10:30',
          },
          client: {
            lastname: 'Иванов',
            firstname: 'Иван',
            phone: '79123456789',
          },
          comment: 'Консультация',
        },
      },
    ]);
    assert.equal(JSON.stringify(response.body).includes('Пациент-маркер'), false);
    assert.equal(JSON.stringify(response.body).includes('Врач-маркер'), false);
    assert.equal(JSON.stringify(response.body).includes('79123456789'), false);
  });

  it('при совпадении фамилии дополняет клиента данными и id пациента МИС', async () => {
    const { app, state } = makeAppointmentsApp();
    state.searchPayload = {
      status: 'success',
      data: {
        id: '321',
        lastname: 'ИВАНОВ',
        firstname: 'Пётр',
        middlename: 'Сергеевич',
        birthday: '1980-05-06',
      },
    };
    const payload = validRequest();
    payload.client.lastname = 'иванов';
    payload.client.phone = '8 912 345-67-89';
    payload.client.middlename = 'Петрович';
    const response = await request(app).post('/api/create').send(payload);

    assert.equal(response.status, 200);
    assert.deepEqual(state.calls[1].body.client, {
      phone: '79123456789',
      id: '321',
      lastname: 'ИВАНОВ',
      firstname: 'Пётр',
      middlename: 'Сергеевич',
      birthday: '1980-05-06',
    });
  });

  it('сравнивает фамилии без учёта регистра и разницы ё/е', async () => {
    const { app, state } = makeAppointmentsApp();
    state.searchPayload = {
      status: 'success',
      data: { id: 7, lastname: 'Семенов', firstname: 'Семён' },
    };
    const payload = validRequest();
    payload.client.lastname = ' семёнов ';
    await request(app).post('/api/create').send(payload).expect(200);
    assert.equal(state.calls[1].body.client.id, 7);
    assert.equal(state.calls[1].body.client.lastname, 'Семенов');
  });

  it('не привязывает чужого пациента при несовпадении фамилии', async () => {
    const { app, state } = makeAppointmentsApp();
    state.searchPayload = {
      status: 'success',
      data: { id: 999, lastname: 'Петров', firstname: 'Пётр' },
    };
    const response = await request(app).post('/api/create').send(validRequest());
    assert.equal(response.status, 200);
    assert.deepEqual(state.calls[1].body.client, {
      lastname: 'Иванов',
      firstname: 'Иван',
      phone: '79123456789',
    });
    assert.equal(Object.prototype.hasOwnProperty.call(state.calls[1].body.client, 'id'), false);
  });

  it('отклоняет некорректное тело безопасным 400 до любых вызовов МИС', async () => {
    const { app, state } = makeAppointmentsApp();
    const invalidPayloads = [
      {},
      { event: validRequest().event },
      { client: validRequest().client },
      {
        ...validRequest(),
        client: { ...validRequest().client, id: 123 },
      },
      {
        ...validRequest(),
        event: { ...validRequest().event, time_start: '25:61' },
      },
      {
        ...validRequest(),
        client: { ...validRequest().client, phone: 'private-phone-marker' },
      },
      { ...validRequest(), comment: ['x'] },
    ];

    for (const payload of invalidPayloads) {
      const response = await request(app).post('/api/create').send(payload);
      assert.equal(response.status, 400);
      assert.deepEqual(response.body, SAFE_VALIDATION_ERROR);
      assert.equal(JSON.stringify(response.body).includes('private-phone-marker'), false);
    }
    assert.deepEqual(state.calls, []);
  });

  it('возвращает только общие безопасные ошибки при сбоях МИС', async () => {
    const { app, state } = makeAppointmentsApp();
    state.failPath = '/searchPatient';
    const searchFailed = await request(app).post('/api/create').send(validRequest());
    assert.equal(searchFailed.status, 502);
    assert.deepEqual(searchFailed.body, SAFE_MIS_ERROR);
    assert.equal(state.calls.length, 1);

    state.failPath = null;
    state.calls.length = 0;
    state.searchPayload = { status: 'error', data: { message: 'private-upstream-marker' } };
    const searchMalformed = await request(app).post('/api/create').send(validRequest());
    assert.equal(searchMalformed.status, 502);
    assert.deepEqual(searchMalformed.body, SAFE_MIS_ERROR);
    assert.equal(state.calls.length, 1);

    state.calls.length = 0;
    state.searchPayload = notFoundPatient();
    state.failPath = '/create';
    const createFailed = await request(app).post('/api/create').send(validRequest());
    assert.equal(createFailed.status, 502);
    assert.deepEqual(createFailed.body, SAFE_MIS_ERROR);
    assert.equal(JSON.stringify(createFailed.body).includes('private-upstream-marker'), false);

    state.failPath = null;
    state.createPayload = { status: 'success', data: { status: 'error' } };
    const createMalformed = await request(app).post('/api/create').send(validRequest());
    assert.equal(createMalformed.status, 502);
    assert.deepEqual(createMalformed.body, SAFE_MIS_ERROR);
  });

  it('не бросает наружу ошибки без подробностей', async () => {
    const service = new AppointmentsService({
      misClient: {
        request: async () => {
          throw new AppointmentMisUnavailableError();
        },
      },
    });
    await assert.rejects(
      service.getSchedule({ event_type: '1', specialist: '2' }),
      (error) => {
        assert.ok(error instanceof AppointmentMisUnavailableError);
        assert.equal(error.cause, undefined);
        assert.equal(error.message, 'MIS appointments are unavailable');
        return true;
      },
    );
  });
});

describe('POST /api/patient/lookup', () => {
  it('возвращает только found и не раскрывает данные пациента из МИС', async () => {
    const { app, state } = makeAppointmentsApp();
    state.searchPayload = foundPatient();

    const response = await request(app)
      .post('/api/patient/lookup')
      .send({ phone: '8 (912) 345-67-89' });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      status: 'success',
      data: { found: true },
    });
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.deepEqual(state.calls, [
      {
        method: 'GET',
        path: '/searchPatient',
        query: { phone: '79123456789' },
        body: undefined,
      },
    ]);
    const serialized = JSON.stringify(response.body);
    for (const marker of ['ИВАНОВ', 'Пётр', '1980-05-06', '79123456789']) {
      assert.equal(serialized.includes(marker), false);
    }
  });

  it('принимает строковый id пациента, как его реально возвращает МИС', async () => {
    const { app, state } = makeAppointmentsApp();
    state.searchPayload = {
      status: 'success',
      data: {
        id: '196',
        lastname: 'ИВАНОВ',
        firstname: 'Пётр',
        middlename: 'Сергеевич',
        birthday: '1980-05-06',
      },
    };

    const response = await request(app)
      .post('/api/patient/lookup')
      .send({ phone: '+7 (912) 345-67-89' });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      status: 'success',
      data: { found: true },
    });
    const serialized = JSON.stringify(response.body);
    for (const marker of ['196', 'ИВАНОВ', 'Пётр', '1980-05-06']) {
      assert.equal(serialized.includes(marker), false);
    }
  });

  it('возвращает found: false, если пациент не найден или в записи МИС нет ФИО', async () => {
    const { app, state } = makeAppointmentsApp();

    state.searchPayload = notFoundPatient();
    const notFound = await request(app)
      .post('/api/patient/lookup')
      .send({ phone: '79123456789' });
    assert.equal(notFound.status, 200);
    assert.deepEqual(notFound.body, {
      status: 'success',
      data: { found: false },
    });

    state.searchPayload = {
      status: 'success',
      data: { id: 5, lastname: 'Иванов' },
    };
    const incomplete = await request(app)
      .post('/api/patient/lookup')
      .send({ phone: '79123456789' });
    assert.equal(incomplete.status, 200);
    assert.deepEqual(incomplete.body, {
      status: 'success',
      data: { found: false },
    });
    assert.equal(JSON.stringify(incomplete.body).includes('Иванов'), false);
  });

  it('отклоняет неверное тело безопасным 400 до обращения в МИС', async () => {
    const { app, state } = makeAppointmentsApp();
    for (const payload of [
      {},
      { phone: 'private-phone-marker' },
      { phone: '+7 (912) 345-67-89', extra: 'private-extra-marker' },
      { phone: '+7 (912) 345-67-89', lastname: 'private-name-marker' },
    ]) {
      const response = await request(app)
        .post('/api/patient/lookup')
        .send(payload);
      assert.equal(response.status, 400, JSON.stringify(payload));
      assert.deepEqual(response.body, SAFE_VALIDATION_ERROR);
      assert.equal(
        JSON.stringify(response.body).includes('private-'),
        false,
      );
    }
    assert.deepEqual(state.calls, []);
  });

  it('превращает сбой или неожиданный ответ МИС в безопасный 502', async () => {
    const { app, state } = makeAppointmentsApp();
    state.failPath = '/searchPatient';
    const failed = await request(app)
      .post('/api/patient/lookup')
      .send({ phone: '79123456789' });
    assert.equal(failed.status, 502);
    assert.deepEqual(failed.body, SAFE_MIS_ERROR);
    assert.equal(JSON.stringify(failed.body).includes('private-upstream-marker'), false);

    state.failPath = null;
    state.searchPayload = {
      status: 'error',
      data: { message: 'private-upstream-marker' },
    };
    const malformed = await request(app)
      .post('/api/patient/lookup')
      .send({ phone: '79123456789' });
    assert.equal(malformed.status, 502);
    assert.deepEqual(malformed.body, SAFE_MIS_ERROR);
    assert.equal(JSON.stringify(malformed.body).includes('private-upstream-marker'), false);
  });
});

describe('POST /api/create для существующего пациента', () => {
  const existingRequest = () => ({
    event: {
      event_type: 10,
      specialist: 20,
      date: '2026-12-24',
      time_start: '10:30',
    },
    client: { phone: '8 912 345-67-89' },
    existingPatient: true,
    comment: '  Консультация  ',
  });

  it('берёт ФИО, отчество, дату рождения и id из МИС, передавая только телефон', async () => {
    const { app, state } = makeAppointmentsApp();
    state.searchPayload = foundPatient();

    const response = await request(app)
      .post('/api/create')
      .send(existingRequest());

    assert.equal(response.status, 200);
    assert.deepEqual(state.calls[0], {
      method: 'GET',
      path: '/searchPatient',
      query: { phone: '79123456789' },
      body: undefined,
    });
    assert.deepEqual(state.calls[1].body, {
      event: {
        event_type: 10,
        specialist: 20,
        date: '2026-12-24',
        time_start: '10:30',
      },
      client: {
        phone: '79123456789',
        id: 321,
        lastname: 'ИВАНОВ',
        firstname: 'Пётр',
        middlename: 'Сергеевич',
        birthday: '1980-05-06',
      },
      comment: 'Консультация',
    });
    const serialized = JSON.stringify(response.body);
    for (const marker of ['ИВАНОВ', 'Пётр', '1980-05-06', '79123456789']) {
      assert.equal(serialized.includes(marker), false);
    }
  });

  it('сохраняет строковый id пациента из МИС при создании записи', async () => {
    const { app, state } = makeAppointmentsApp();
    state.searchPayload = {
      status: 'success',
      data: {
        id: '196',
        lastname: 'ИВАНОВ',
        firstname: 'Пётр',
        birthday: '1980-05-06',
      },
    };

    const response = await request(app)
      .post('/api/create')
      .send(existingRequest());

    assert.equal(response.status, 200);
    assert.deepEqual(state.calls[1].body.client, {
      phone: '79123456789',
      id: '196',
      lastname: 'ИВАНОВ',
      firstname: 'Пётр',
      birthday: '1980-05-06',
    });
    assert.equal(JSON.stringify(response.body).includes('196'), false);
  });

  it('возвращает безопасный 422, если пациент не найден или в записи нет ФИО', async () => {
    const { app, state } = makeAppointmentsApp();

    state.searchPayload = notFoundPatient();
    const notFound = await request(app)
      .post('/api/create')
      .send(existingRequest());
    assert.equal(notFound.status, 422);
    assert.deepEqual(notFound.body, SAFE_PATIENT_NOT_FOUND);
    assert.equal(state.calls.length, 1);

    state.calls.length = 0;
    state.searchPayload = {
      status: 'success',
      data: { id: 5, lastname: 'Иванов' },
    };
    const incomplete = await request(app)
      .post('/api/create')
      .send(existingRequest());
    assert.equal(incomplete.status, 422);
    assert.deepEqual(incomplete.body, SAFE_PATIENT_NOT_FOUND);
    assert.equal(state.calls.length, 1);
    assert.equal(state.calls[0].path, '/searchPatient');
  });

  it('не создаёт запись при сбое поиска пациента', async () => {
    const { app, state } = makeAppointmentsApp();
    state.failPath = '/searchPatient';
    const response = await request(app)
      .post('/api/create')
      .send(existingRequest());
    assert.equal(response.status, 502);
    assert.deepEqual(response.body, SAFE_MIS_ERROR);
    assert.equal(state.calls.length, 1);
  });

  it('отклоняет лишние поля в режиме существующего пациента до обращения в МИС', async () => {
    const { app, state } = makeAppointmentsApp();
    const response = await request(app)
      .post('/api/create')
      .send({
        ...existingRequest(),
        client: { phone: '79123456789', lastname: 'Иванов' },
      });
    assert.equal(response.status, 400);
    assert.deepEqual(response.body, SAFE_VALIDATION_ERROR);
    assert.deepEqual(state.calls, []);
  });
});
