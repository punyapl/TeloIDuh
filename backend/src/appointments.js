const PHONE_ALLOWED_CHARACTERS = /^\+?[0-9()\- ]+$/;
const TIME_START_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME_END_PATTERN = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;
const COMMENT_CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const MAX_NAME_LENGTH = 100;
const MAX_PHONE_LENGTH = 32;
const MAX_COMMENT_LENGTH = 1000;

const TOP_LEVEL_KEYS = new Set(['event', 'client', 'comment', 'existingPatient']);
const EVENT_KEYS = new Set(['event_type', 'specialist', 'date', 'time_start']);
const CLIENT_KEYS = new Set([
  'lastname',
  'firstname',
  'middlename',
  'phone',
  'birthday',
]);
const EXISTING_CLIENT_KEYS = new Set(['phone']);
const PATIENT_LOOKUP_KEYS = new Set(['phone']);
const SCHEDULE_KEYS = new Set([
  'event_type',
  'specialist',
  'date_start',
  'date_end',
]);
const PATIENT_NAME_FIELDS = ['lastname', 'firstname', 'middlename'];

export class AppointmentValidationError extends Error {
  constructor() {
    super('Invalid appointment request');
    this.name = 'AppointmentValidationError';
    this.code = 'invalid_request';
  }
}

export class AppointmentMisResponseError extends Error {
  constructor() {
    super('Invalid MIS response');
    this.name = 'AppointmentMisResponseError';
    this.code = 'mis_invalid_response';
  }
}

function invalid() {
  throw new AppointmentValidationError();
}

function invalidMisResponse() {
  throw new AppointmentMisResponseError();
}

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function assertOnlyKeys(object, allowedKeys) {
  for (const key of Object.keys(object)) {
    if (!allowedKeys.has(key)) invalid();
  }
}

function parsePositiveInteger(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    invalid();
  }
  return value;
}

function parsePositiveId(value) {
  if (typeof value === 'number') return parsePositiveInteger(value);
  if (typeof value === 'string') {
    const raw = value.trim();
    if (!/^[1-9]\d*$/.test(raw)) invalid();
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed)) invalid();
    return parsed;
  }
  invalid();
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function normalizeName(value) {
  if (typeof value !== 'string') invalid();
  const trimmed = value.trim();
  if (CONTROL_CHARACTERS.test(trimmed)) invalid();
  const normalized = trimmed.replace(/\s+/g, ' ');
  if (
    normalized.length === 0 ||
    normalized.length > MAX_NAME_LENGTH
  ) {
    invalid();
  }
  return normalized;
}

function normalizeOptionalName(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') invalid();
  const trimmed = value.trim();
  if (CONTROL_CHARACTERS.test(trimmed)) invalid();
  const normalized = trimmed.replace(/\s+/g, ' ');
  if (normalized.length === 0) return undefined;
  if (normalized.length > MAX_NAME_LENGTH) invalid();
  return normalized;
}

/**
 * Приводит российский номер к виду 7XXXXXXXXXX. Номер не может содержать
 * ничего, кроме цифр и обычных разделителей, чтобы не пропустить скрытые символы.
 */
export function normalizePhone(value) {
  if (typeof value !== 'string') invalid();
  const raw = value.trim();
  if (
    raw.length === 0 ||
    raw.length > MAX_PHONE_LENGTH ||
    !PHONE_ALLOWED_CHARACTERS.test(raw)
  ) {
    invalid();
  }

  const digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) {
    if (digits.length === 11 && digits[0] === '7') return digits;
    invalid();
  }
  if (digits.length === 10) return `7${digits}`;
  if (digits.length === 11 && (digits[0] === '7' || digits[0] === '8')) {
    return `7${digits.slice(1)}`;
  }
  invalid();
}

function normalizeComment(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') invalid();
  const normalized = value.trim();
  if (normalized.length === 0) return undefined;
  if (
    normalized.length > MAX_COMMENT_LENGTH ||
    COMMENT_CONTROL_CHARACTERS.test(normalized)
  ) {
    invalid();
  }
  return normalized;
}

/**
 * Строгая валидация тела /api/create: только документированные поля,
 * обязательные event/client, безопасные примитивы и никакого client.id от клиента.
 */
export function parseCreateAppointmentRequest(input) {
  if (!isPlainRecord(input)) invalid();
  assertOnlyKeys(input, TOP_LEVEL_KEYS);
  if (
    input.existingPatient !== undefined &&
    input.existingPatient !== true
  ) {
    invalid();
  }
  const existingPatient = input.existingPatient === true;

  const event = input.event;
  if (!isPlainRecord(event)) invalid();
  assertOnlyKeys(event, EVENT_KEYS);
  const eventType = parsePositiveInteger(event.event_type);
  const specialist = parsePositiveInteger(event.specialist);
  if (!isValidIsoDate(event.date)) invalid();
  if (typeof event.time_start !== 'string' || !TIME_START_PATTERN.test(event.time_start)) {
    invalid();
  }

  const client = input.client;
  if (!isPlainRecord(client)) invalid();
  let normalizedClient;
  if (existingPatient) {
    // Для пациента, уже бывшего в клинике, форма присылает только телефон.
    // Остальные данные для записи прокси берёт из МИС после поиска.
    assertOnlyKeys(client, EXISTING_CLIENT_KEYS);
    if (!hasOwn(client, 'phone')) invalid();
    normalizedClient = { phone: normalizePhone(client.phone) };
  } else {
    assertOnlyKeys(client, CLIENT_KEYS);
    const lastname = normalizeName(client.lastname);
    const firstname = normalizeName(client.firstname);
    const middlename = normalizeOptionalName(client.middlename);
    const phone = normalizePhone(client.phone);
    if (client.birthday !== undefined && !isValidIsoDate(client.birthday)) invalid();

    normalizedClient = { lastname, firstname, phone };
    if (middlename !== undefined) normalizedClient.middlename = middlename;
    if (client.birthday !== undefined) normalizedClient.birthday = client.birthday;
  }

  const comment = normalizeComment(input.comment);
  const normalized = {
    event: {
      event_type: eventType,
      specialist,
      date: event.date,
      time_start: event.time_start,
    },
    client: normalizedClient,
  };
  if (existingPatient) normalized.existingPatient = true;
  if (comment !== undefined) normalized.comment = comment;
  return normalized;
}

/**
 * Валидирует тело POST /api/patient/lookup. Принимает только телефон,
 * потому что этого достаточно для поиска пациента в МИС.
 */
export function parsePatientLookupRequest(input) {
  if (!isPlainRecord(input)) invalid();
  assertOnlyKeys(input, PATIENT_LOOKUP_KEYS);
  if (!hasOwn(input, 'phone')) invalid();
  return { phone: normalizePhone(input.phone) };
}

/**
 * Валидирует query /api/schedule и возвращает только четыре разрешённых поля.
 * Все параметры необязательны по контракту МИС, но пустые и неизвестные значения запрещены.
 */
export function parseScheduleQuery(input) {
  if (!isPlainRecord(input)) invalid();
  assertOnlyKeys(input, SCHEDULE_KEYS);

  const normalized = {};
  for (const key of ['event_type', 'specialist']) {
    if (!hasOwn(input, key)) continue;
    const raw = input[key];
    if (typeof raw !== 'string' || raw.trim() === '') invalid();
    normalized[key] = parsePositiveId(raw);
  }

  for (const key of ['date_start', 'date_end']) {
    if (!hasOwn(input, key)) continue;
    const raw = input[key];
    if (!isValidIsoDate(raw)) invalid();
    normalized[key] = raw;
  }

  if (
    normalized.date_start !== undefined &&
    normalized.date_end !== undefined &&
    normalized.date_start > normalized.date_end
  ) {
    invalid();
  }
  return normalized;
}

function normalizeSurname(value) {
  return typeof value === 'string'
    ? value.normalize('NFKC').toLowerCase().replace(/ё/g, 'е').trim().replace(/\s+/g, ' ')
    : '';
}

/**
 * DEXTRA возвращает id пациента строкой ("196"), хотя Swagger описывает его
 * как integer. Принимаем оба варианта и не меняем тип значения.
 */
function normalizePatientId(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const raw = value.trim();
    if (!/^[1-9]\d*$/.test(raw)) return null;
    return Number.isSafeInteger(Number(raw)) ? raw : null;
  }
  return null;
}

function readOptionalMisString(value, maxLength = MAX_NAME_LENGTH) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') invalidMisResponse();
  const normalized = value.trim();
  if (normalized === '') return undefined;
  if (normalized.length > maxLength || CONTROL_CHARACTERS.test(normalized)) {
    invalidMisResponse();
  }
  return normalized;
}

/**
 * Внутренний разбор ответа /searchPatient. Наружу эти поля не возвращаются.
 * Ответ с message без id считается «пациент не найден», как в референсе.
 */
export function extractMisPatient(payload) {
  if (
    !isPlainRecord(payload) ||
    payload.status !== 'success' ||
    !isPlainRecord(payload.data)
  ) {
    invalidMisResponse();
  }

  const data = payload.data;
  if (!hasOwn(data, 'id') || data.id === undefined || data.id === null) {
    if (typeof data.message === 'string' && data.message.trim() !== '') return null;
    invalidMisResponse();
  }
  const patientId = normalizePatientId(data.id);
  if (patientId === null) invalidMisResponse();

  const patient = { id: patientId };
  for (const field of PATIENT_NAME_FIELDS) {
    const value = readOptionalMisString(data[field]);
    if (value !== undefined) patient[field] = value;
  }
  if (data.birthday !== undefined && data.birthday !== null && data.birthday !== '') {
    if (!isValidIsoDate(data.birthday)) invalidMisResponse();
    patient.birthday = data.birthday;
  }
  return patient;
}

/**
 * При совпадении фамилии дополняем запись каноническими данными найденного
 * пациента МИС и его id. Телефон всегда остаётся нормализованным из запроса.
 */
export function mergePatientForCreate(client, patient) {
  if (
    !patient ||
    normalizeSurname(patient.lastname) === '' ||
    normalizeSurname(patient.lastname) !== normalizeSurname(client.lastname)
  ) {
    return { ...client };
  }

  const merged = { ...client, id: patient.id };
  for (const field of PATIENT_NAME_FIELDS) {
    if (typeof patient[field] === 'string' && patient[field] !== '') {
      merged[field] = patient[field];
    }
  }
  if (patient.birthday !== undefined) merged.birthday = patient.birthday;
  merged.phone = client.phone;
  return merged;
}

/**
 * Собирает клиента для записи существующего пациента только из данных МИС.
 * Возвращает null, если в найденной записи нет обязательных для /create ФИО.
 */
export function buildExistingPatientForCreate(client, patient) {
  if (!patient) return null;
  const patientId = normalizePatientId(patient.id);
  if (patientId === null) return null;
  const lastname = typeof patient.lastname === 'string' ? patient.lastname.trim() : '';
  const firstname = typeof patient.firstname === 'string' ? patient.firstname.trim() : '';
  if (lastname === '' || firstname === '') return null;

  const existingClient = {
    phone: client.phone,
    id: patientId,
    lastname,
    firstname,
  };
  const middlename =
    typeof patient.middlename === 'string' ? patient.middlename.trim() : '';
  if (middlename !== '') existingClient.middlename = middlename;
  if (typeof patient.birthday === 'string' && patient.birthday !== '') {
    existingClient.birthday = patient.birthday;
  }
  return existingClient;
}

export function assertScheduleResponse(payload) {
  if (
    !isPlainRecord(payload) ||
    payload.status !== 'success' ||
    !isPlainRecord(payload.data) ||
    (!isPlainRecord(payload.data.list) && !Array.isArray(payload.data.list))
  ) {
    invalidMisResponse();
  }
  if (Array.isArray(payload.data.list)) {
    if (payload.data.list.length > 0) invalidMisResponse();
    return {
      ...payload,
      data: { ...payload.data, list: {} },
    };
  }
  return payload;
}

/**
 * Возвращаем только фиксированный безопасный результат записи.
 * ФИО, телефон, специалист и сообщение из ответа МИС наружу не попадают.
 */
export function buildSafeCreateResponse(payload, request) {
  if (
    !isPlainRecord(payload) ||
    payload.status !== 'success' ||
    !isPlainRecord(payload.data) ||
    payload.data.status !== 'success'
  ) {
    invalidMisResponse();
  }

  const event = {
    date: request.event.date,
    time_start: request.event.time_start,
  };
  const upstreamEvent = payload.data.event;
  if (
    isPlainRecord(upstreamEvent) &&
    typeof upstreamEvent.time_end === 'string' &&
    TIME_END_PATTERN.test(upstreamEvent.time_end)
  ) {
    event.time_end = upstreamEvent.time_end;
  }

  return {
    status: 'success',
    data: {
      status: 'success',
      message: 'Запись успешно создана',
      event,
    },
  };
}
