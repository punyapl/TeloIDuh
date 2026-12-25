import { Router } from 'express';
import {
  AppointmentMisUnavailableError,
  AppointmentPatientNotFoundError,
  AppointmentValidationError,
} from '../appointmentService.js';

const SERVICE_UNAVAILABLE = Object.freeze({
  status: 'error',
  error: {
    type: 'service_unavailable',
    message: 'Appointment service is unavailable',
  },
});

const INVALID_REQUEST = Object.freeze({
  status: 'error',
  error: {
    type: 'invalid_request',
    message: 'Invalid request',
  },
});

const MIS_UNAVAILABLE = Object.freeze({
  status: 'error',
  error: {
    type: 'mis_unavailable',
    message: 'MIS is unavailable',
  },
});

const PATIENT_NOT_FOUND = Object.freeze({
  status: 'error',
  error: {
    type: 'patient_not_found',
    message: 'Patient is not found',
  },
});

function handleAppointmentsError(error, res, next) {
  res.locals.errorCause = error;
  if (error instanceof AppointmentValidationError) {
    res.status(400).json(INVALID_REQUEST);
    return;
  }
  if (error instanceof AppointmentPatientNotFoundError) {
    res.status(422).json(PATIENT_NOT_FOUND);
    return;
  }
  if (error instanceof AppointmentMisUnavailableError) {
    res.status(502).json(MIS_UNAVAILABLE);
    return;
  }
  next(error);
}

export function createAppointmentsRouter({ appointmentsService } = {}) {
  const router = Router();

  router.use((req, res, next) => {
    // Расписание, поиск пациента и запись не должны кешироваться браузером/прокси.
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/schedule', async (req, res, next) => {
    if (!appointmentsService) {
      res.status(503).json(SERVICE_UNAVAILABLE);
      return;
    }
    try {
      const payload = await appointmentsService.getSchedule(req.query);
      res.json(payload);
    } catch (error) {
      handleAppointmentsError(error, res, next);
    }
  });

  router.post('/create', async (req, res, next) => {
    if (!appointmentsService) {
      res.status(503).json(SERVICE_UNAVAILABLE);
      return;
    }
    try {
      const payload = await appointmentsService.createAppointment(req.body);
      res.json(payload);
    } catch (error) {
      handleAppointmentsError(error, res, next);
    }
  });

  router.post('/patient/lookup', async (req, res, next) => {
    if (!appointmentsService) {
      res.status(503).json(SERVICE_UNAVAILABLE);
      return;
    }
    try {
      const payload = await appointmentsService.lookupPatient(req.body);
      res.json(payload);
    } catch (error) {
      handleAppointmentsError(error, res, next);
    }
  });

  return router;
}
