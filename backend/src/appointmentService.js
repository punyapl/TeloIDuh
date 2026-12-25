import {
  AppointmentMisResponseError,
  AppointmentValidationError,
  assertScheduleResponse,
  buildExistingPatientForCreate,
  buildSafeCreateResponse,
  extractMisPatient,
  mergePatientForCreate,
  parseCreateAppointmentRequest,
  parsePatientLookupRequest,
  parseScheduleQuery,
} from './appointments.js';
import {
  errorToLog,
  isPatientDataMisPath,
  sanitizeForLog,
} from './logging.js';

export class AppointmentMisUnavailableError extends Error {
  constructor(diagnostic = null) {
    super('MIS appointments are unavailable');
    this.name = 'AppointmentMisUnavailableError';
    this.code = 'mis_unavailable';
    if (diagnostic) this.diagnostic = diagnostic;
  }
}

export class AppointmentPatientNotFoundError extends Error {
  constructor() {
    super('Patient is not found');
    this.name = 'AppointmentPatientNotFoundError';
    this.code = 'patient_not_found';
  }
}

function getErrorDiagnostic(error) {
  if (!(error instanceof Error)) return { name: 'UnknownError' };
  const diagnostic = { name: error.name };
  if (typeof error.code === 'string') diagnostic.code = error.code;
  if (Number.isInteger(error.httpStatus)) diagnostic.httpStatus = error.httpStatus;
  return diagnostic;
}

/**
 * Онлайн-запись не кешируется: расписание берётся из МИС при каждом запросе,
 * поиск пациента и создание записи также всегда идут в МИС.
 */
export class AppointmentsService {
  #misClient;
  #logger;

  constructor({ misClient, logger = null } = {}) {
    if (!misClient || typeof misClient.request !== 'function') {
      throw new TypeError('AppointmentsService: не задан misClient');
    }
    if (logger !== null && typeof logger?.error !== 'function') {
      throw new TypeError('AppointmentsService: logger.error должен быть функцией');
    }
    this.#misClient = misClient;
    this.#logger = logger;
  }

  #logInvalidResponse(path, payload, error) {
    if (!this.#logger) return;
    const timestamp = new Date().toISOString();
    const redactFreeText = isPatientDataMisPath(path);
    const method = path === '/create' ? 'POST' : 'GET';
    this.#logger.error(
      `[${timestamp}] [MIS] ${method} ${path} -> 200 (${error.code})`,
    );
    this.#logger.error(
      `[${timestamp}] [MIS] response:`,
      sanitizeForLog(payload, { redactFreeText }),
    );
    this.#logger.error(
      `[${timestamp}] [MIS] cause:`,
      errorToLog(error, { redactFreeText }),
    );
  }

  async #misRequest(method, path, options) {
    try {
      return await this.#misClient.request(method, path, options);
    } catch (error) {
      throw new AppointmentMisUnavailableError(getErrorDiagnostic(error));
    }
  }

  async #searchPatient(phone) {
    const searchPayload = await this.#misRequest('GET', '/searchPatient', {
      query: { phone },
    });
    try {
      return extractMisPatient(searchPayload);
    } catch (error) {
      if (error instanceof AppointmentMisResponseError) {
        this.#logInvalidResponse('/searchPatient', searchPayload, error);
        throw new AppointmentMisUnavailableError(getErrorDiagnostic(error));
      }
      throw error;
    }
  }

  async getSchedule(rawQuery) {
    const query = parseScheduleQuery(rawQuery);
    const payload = await this.#misRequest('GET', '/schedule', { query });
    try {
      return assertScheduleResponse(payload);
    } catch (error) {
      if (error instanceof AppointmentMisResponseError) {
        this.#logInvalidResponse('/schedule', payload, error);
        throw new AppointmentMisUnavailableError(getErrorDiagnostic(error));
      }
      throw error;
    }
  }

  /**
   * Безопасная проверка: существует ли пациент с таким телефоном.
   * Наружу возвращается только признак found, без персональных данных.
   */
  async lookupPatient(rawRequest) {
    const { phone } = parsePatientLookupRequest(rawRequest);
    const patient = await this.#searchPatient(phone);
    const existingClient = buildExistingPatientForCreate({ phone }, patient);
    return {
      status: 'success',
      data: { found: existingClient !== null },
    };
  }

  async createAppointment(rawRequest) {
    const request = parseCreateAppointmentRequest(rawRequest);
    const patient = await this.#searchPatient(request.client.phone);

    let client;
    if (request.existingPatient === true) {
      client = buildExistingPatientForCreate(request.client, patient);
      if (!client) throw new AppointmentPatientNotFoundError();
    } else {
      client = mergePatientForCreate(request.client, patient);
    }
    const body = { event: request.event, client };
    if (request.comment !== undefined) body.comment = request.comment;

    const createPayload = await this.#misRequest('POST', '/create', { body });
    try {
      return buildSafeCreateResponse(createPayload, request);
    } catch (error) {
      if (error instanceof AppointmentMisResponseError) {
        this.#logInvalidResponse('/create', createPayload, error);
        throw new AppointmentMisUnavailableError(getErrorDiagnostic(error));
      }
      throw error;
    }
  }
}

export { AppointmentValidationError };
