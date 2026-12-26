import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cron from 'node-cron';
import dotenv from 'dotenv';
import { AppointmentsService } from './appointmentService.js';
import { CacheStore } from './cache.js';
import { ConfigError, loadConfig } from './config.js';
import { createApp } from './app.js';
import { MisClient } from './misClient.js';
import { SpecialistEventTypesService } from './specialistEventTypesService.js';
import { SpecialistsService } from './specialistService.js';
import { StrapiClient } from './strapiClient.js';
import {
  SERVICES_CRON,
  SERVICES_TIMEZONE,
  refreshServices,
} from './routes/services.js';

const backendRoot = fileURLToPath(new URL('..', import.meta.url));

dotenv.config({
  path: path.join(backendRoot, '.env'),
  quiet: true,
});

function main() {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    console.error(
      error instanceof ConfigError ? error.message : 'Некорректная конфигурация backend',
    );
    process.exitCode = 1;
    return;
  }

  const cacheDirectory = path.join(backendRoot, 'cache');
  const cacheStore = new CacheStore({
    filePath: path.join(cacheDirectory, 'services.json'),
  });
  const misClient = new MisClient({
    baseUrl: config.misApiBaseUrl,
    token: config.misApiToken,
    logger: console,
  });
  const strapiClient = config.strapiUrl
    ? new StrapiClient({
        baseUrl: config.strapiUrl,
        token: config.strapiApiToken,
      })
    : null;
  const specialistsService = new SpecialistsService({
    misCacheStore: new CacheStore({
      filePath: path.join(cacheDirectory, 'specialists-mis.json'),
    }),
    strapiCacheStore: new CacheStore({
      filePath: path.join(cacheDirectory, 'specialists-strapi.json'),
    }),
    misClient,
    strapiClient,
    misBaseUrl: config.misApiBaseUrl,
    strapiBaseUrl: config.strapiUrl,
    eventCacheTtlMs: config.specialistsEventCacheTtlMs,
    eventCacheMaxEntries: config.specialistsEventCacheMaxEntries,
  });
  const specialistEventTypesService = new SpecialistEventTypesService({ misClient });
  const appointmentsService = new AppointmentsService({ misClient, logger: console });
  const app = createApp({
    config,
    cacheStore,
    specialistsService,
    specialistEventTypesService,
    appointmentsService,
    previewClient: strapiClient,
    logger: console,
  });

  async function updateServicesCache() {
    try {
      const cached = await refreshServices({ misClient, cacheStore });
      console.log(`Кеш услуг обновлён: ${cached.totalRecords} записей`);
    } catch {
      console.error(
        'Не удалось обновить кеш услуг; остаётся последний удачный кеш, если он есть',
      );
    }
  }

  async function updateMisSpecialistsCache() {
    try {
      const cached = await specialistsService.refreshMis();
      console.log(`Кеш врачей МИС обновлён: ${cached.totalRecords} записей`);
    } catch {
      console.error(
        'Не удалось обновить кеш врачей МИС; остаётся последний удачный кеш, если он есть',
      );
    }
  }

  async function updateStrapiSpecialistsCache() {
    if (!strapiClient) {
      console.error(
        'Кеш врачей Strapi не обновляется: не задан STRAPI_URL',
      );
      return;
    }
    try {
      const cached = await specialistsService.refreshStrapi();
      console.log(`Кеш врачей Strapi обновлён: ${cached.totalRecords} записей`);
    } catch {
      console.error(
        'Не удалось обновить кеш врачей Strapi; остаётся последний удачный кеш, если он есть',
      );
    }
  }

  const server = app.listen(config.port, config.host, () => {
    console.log(`TeloIDuh backend слушает ${config.host}:${config.port}`);
  });

  const cacheTask = cron.schedule(
    SERVICES_CRON,
    () => {
      void updateServicesCache();
    },
    { timezone: SERVICES_TIMEZONE },
  );
  const misSpecialistsTask = cron.schedule(
    SERVICES_CRON,
    () => {
      void updateMisSpecialistsCache();
    },
    { timezone: SERVICES_TIMEZONE },
  );
  const strapiSpecialistsTask = cron.schedule(
    SERVICES_CRON,
    () => {
      void updateStrapiSpecialistsCache();
    },
    { timezone: SERVICES_TIMEZONE },
  );

  void updateServicesCache();
  void updateMisSpecialistsCache();
  void updateStrapiSpecialistsCache();

  function shutdown() {
    cacheTask.stop();
    misSpecialistsTask.stop();
    strapiSpecialistsTask.stop();
    server.close(() => process.exit(0));
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main();
