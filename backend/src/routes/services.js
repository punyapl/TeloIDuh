import { Router } from 'express';

export const SERVICES_CRON = '0 * * * *';
export const SERVICES_TIMEZONE = 'Asia/Novosibirsk';

const translitMap = Object.freeze({
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo',
  ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u',
  ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
});

const CACHE_UNAVAILABLE = Object.freeze({
  status: 'error',
  error: {
    type: 'cache_unavailable',
    message: 'Cached data is not available',
  },
});

const SERVICE_UNAVAILABLE = Object.freeze({
  status: 'error',
  error: {
    type: 'service_unavailable',
    message: 'Specialist services are unavailable',
  },
});

const INVALID_SPECIALIST = Object.freeze({
  status: 'error',
  error: {
    type: 'invalid_specialist',
    message: 'Invalid specialist',
  },
});

const MIS_UNAVAILABLE = Object.freeze({
  status: 'error',
  error: {
    type: 'mis_unavailable',
    message: 'MIS is unavailable',
  },
});

export function generateSlug(text) {
  if (typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .split('')
    .map((character) => translitMap[character] ?? character)
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function parseGroupName(groupName) {
  if (!groupName || typeof groupName !== 'string') {
    return { group: null, subgroup: null };
  }

  const parts = groupName.split('/').map((part) => part.trim());
  if (parts.length === 1) return { group: parts[0], subgroup: null };

  return {
    group: parts[0],
    subgroup: parts.slice(1).join('/'),
  };
}

export function transformServicesWithSubgroups(services) {
  return services.map((service) => {
    if (!service?.group?.name || typeof service.group.name !== 'string') {
      return service;
    }

    const parsed = parseGroupName(service.group.name);
    if (!parsed.subgroup) return service;

    return {
      ...service,
      group: {
        ...service.group,
        name: parsed.group,
        subgroup: {
          id: generateSlug(parsed.subgroup),
          name: parsed.subgroup,
        },
      },
    };
  });
}

export function buildGroupsHierarchy(services) {
  const groupsMap = new Map();

  for (const service of services) {
    if (!service?.group) continue;

    const groupName = service.group.name;
    if (typeof groupName !== 'string' || groupName === '') continue;

    if (!groupsMap.has(groupName)) {
      groupsMap.set(groupName, {
        ids: new Set(),
        name: groupName,
        hasSubgroups: false,
        subgroups: new Map(),
        servicesCount: 0,
      });
    }

    const group = groupsMap.get(groupName);
    group.ids.add(service.group.id);
    group.servicesCount += 1;

    if (service.group.subgroup) {
      const { id, name } = service.group.subgroup;
      group.hasSubgroups = true;
      if (!group.subgroups.has(id)) {
        group.subgroups.set(id, { id, name, servicesCount: 0 });
      }
      group.subgroups.get(id).servicesCount += 1;
    }
  }

  return Array.from(groupsMap.values()).map((group) => {
    const ids = Array.from(group.ids);
    const result = {
      id: ids[0],
      ids,
      name: group.name,
      hasSubgroups: group.hasSubgroups,
      servicesCount: group.servicesCount,
    };
    if (group.hasSubgroups) {
      result.subgroups = Array.from(group.subgroups.values());
    }
    return result;
  });
}

function singleQueryValue(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return '';
}

function positiveInteger(value) {
  const raw = singleQueryValue(value).trim();
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseSpecialistId(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseGroupIds(queryGroup) {
  const values = Array.isArray(queryGroup) ? queryGroup : [queryGroup];
  const groupIds = [];

  for (const value of values) {
    if (typeof value !== 'string') continue;
    for (const part of value.split(',')) {
      const id = Number.parseInt(part.trim(), 10);
      if (!Number.isNaN(id)) groupIds.push(id);
    }
  }
  return groupIds;
}

function matchesText(service, searchLower) {
  const fields = [service?.name, service?.category, service?.group?.name];
  return fields.some(
    (field) =>
      typeof field === 'string' && field.toLowerCase().includes(searchLower),
  );
}

export function filterServices(services, query = {}) {
  let filtered = (Array.isArray(services) ? services : []).slice();

  const idRaw = Array.isArray(query.id)
    ? query.id.join(',')
    : singleQueryValue(query.id);
  if (idRaw) {
    const ids = idRaw
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    filtered = filtered.filter((service) => ids.includes(String(service?.id)));
  }

  const subgroup = singleQueryValue(query.subgroup).trim();
  if (subgroup) {
    filtered = filtered.filter(
      (service) => service?.group?.subgroup?.id === subgroup,
    );
  } else if (query.group) {
    const groupIds = parseGroupIds(query.group);
    if (groupIds.length > 0) {
      filtered = filtered.filter((service) =>
        groupIds.includes(service?.group?.id),
      );
    }
  }

  const searchLower = singleQueryValue(query.search).toLowerCase();
  if (searchLower) {
    filtered = filtered.filter((service) => matchesText(service, searchLower));
  }

  const excludeLower = singleQueryValue(query.exclude).toLowerCase();
  if (excludeLower) {
    filtered = filtered.filter((service) => !matchesText(service, excludeLower));
  }

  const sortOrder = singleQueryValue(query.sort).toLowerCase();
  if (sortOrder === 'asc' || sortOrder === 'desc') {
    const direction = sortOrder === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      const aPosition = Number(a?.position) || 0;
      const bPosition = Number(b?.position) || 0;
      return (aPosition - bPosition) * direction;
    });
  }

  const total = filtered.length;
  const limit = positiveInteger(query.limit) ?? total;
  const page = positiveInteger(query.page) ?? 1;
  const startIndex = (page - 1) * limit;
  const list = filtered.slice(startIndex, startIndex + limit);
  const hasMore = startIndex < total && total - startIndex > limit;

  return {
    list,
    meta: { hasMore, limit, page, total },
  };
}

export async function refreshServices({ misClient, cacheStore, now = () => new Date() }) {
  if (!misClient || typeof misClient.fetchEventTypes !== 'function') {
    throw new TypeError('refreshServices: не задан misClient');
  }
  if (!cacheStore || typeof cacheStore.refresh !== 'function') {
    throw new TypeError('refreshServices: не задан cacheStore');
  }

  return cacheStore.refresh(async () => {
    const sourceEventTypes = await misClient.fetchEventTypes();
    if (!Array.isArray(sourceEventTypes)) {
      throw new TypeError('refreshServices: МИС вернула не массив услуг');
    }
    const eventTypes = transformServicesWithSubgroups(sourceEventTypes);
    return {
      eventTypes,
      totalRecords: eventTypes.length,
      lastUpdated: now().toISOString(),
    };
  });
}

export function createServicesRouter({ cacheStore, specialistEventTypesService = null }) {
  if (!cacheStore || typeof cacheStore.read !== 'function') {
    throw new TypeError('createServicesRouter: не задан cacheStore');
  }
  const router = Router();

  async function readCachedServices() {
    try {
      const cached = await cacheStore.read();
      if (!cached || !Array.isArray(cached.eventTypes)) return null;
      return cached;
    } catch {
      return null;
    }
  }

  router.get('/eventTypeList', async (req, res) => {
    if (Object.prototype.hasOwnProperty.call(req.query, 'specialist')) {
      const specialist = parseSpecialistId(req.query.specialist);
      if (specialist === null) {
        res.status(400).json(INVALID_SPECIALIST);
        return;
      }
      if (!specialistEventTypesService) {
        res.status(503).json(SERVICE_UNAVAILABLE);
        return;
      }

      try {
        const { services, fetchedAt } =
          await specialistEventTypesService.getServicesForSpecialist(specialist);
        const eventTypes = transformServicesWithSubgroups(services);
        const total = eventTypes.length;
        res.json({
          status: 'success',
          data: {
            list: eventTypes,
            meta: { hasMore: false, limit: total, page: 1, total },
            lastUpdated: new Date(fetchedAt).toISOString(),
          },
        });
      } catch (error) {
        res.locals.errorCause = error;
        res.status(502).json(MIS_UNAVAILABLE);
      }
      return;
    }

    const cached = await readCachedServices();
    if (!cached) {
      res.status(503).json(CACHE_UNAVAILABLE);
      return;
    }

    const total = cached.eventTypes.length;
    res.json({
      status: 'success',
      data: {
        list: cached.eventTypes,
        meta: { hasMore: false, limit: total, page: 1, total },
        lastUpdated: cached.lastUpdated ?? null,
      },
    });
  });

  router.get('/getCachedServices', async (req, res) => {
    const cached = await readCachedServices();
    if (!cached) {
      res.status(503).json(CACHE_UNAVAILABLE);
      return;
    }

    res.json({
      status: 'success',
      data: filterServices(cached.eventTypes, req.query),
    });
  });

  router.get('/getGroupsStructure', async (req, res) => {
    const cached = await readCachedServices();
    if (!cached) {
      res.status(503).json(CACHE_UNAVAILABLE);
      return;
    }

    res.json({
      status: 'success',
      data: {
        groups: buildGroupsHierarchy(cached.eventTypes),
        lastUpdated: cached.lastUpdated ?? null,
      },
    });
  });

  return router;
}
