function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function hasRichText(value) {
  if (typeof value !== 'string') return false;
  const text = value
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;|&#xa0;/gi, '')
    .trim();
  return text.length > 0;
}

function normalizeMisId(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  return null;
}

function originBase(baseUrl) {
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') return undefined;
  try {
    return `${new URL(baseUrl).origin}/`;
  } catch {
    return undefined;
  }
}

/**
 * Приводит ссылку к абсолютному http(s)-URL. Относительные ссылки
 * разрешаются от корня домена источника (МИС или Strapi).
 */
export function toAbsoluteHttpUrl(rawValue, baseUrl) {
  if (typeof rawValue !== 'string' || rawValue.trim() === '') return null;
  let url;
  try {
    url = new URL(rawValue.trim(), originBase(baseUrl));
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return url.href;
}

function normalizeMisSpecialties(raw) {
  if (!Array.isArray(raw?.speciality)) return [];
  return raw.speciality
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
}

function normalizeStrapiSpecialties(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (isPlainObject(item) && typeof item.name === 'string') {
        return item.name.trim();
      }
      return '';
    })
    .filter(Boolean);
}

function normalizePhoto(raw, baseUrl) {
  if (typeof raw === 'string') return toAbsoluteHttpUrl(raw, baseUrl);
  if (isPlainObject(raw)) return toAbsoluteHttpUrl(raw.url, baseUrl);
  return null;
}

function normalizeStrapiPhoto(raw, baseUrl) {
  if (!Array.isArray(raw)) return normalizePhoto(raw, baseUrl);
  for (const item of raw) {
    const photo = normalizePhoto(item, baseUrl);
    if (photo) return photo;
  }
  return null;
}

/**
 * Фото из Strapi имеет приоритет. Фото МИС используется только тогда,
 * когда в Strapi нет пригодного для показа изображения.
 */
export function selectSpecialistPhoto({
  strapiPhoto,
  misPhoto,
  strapiBaseUrl,
} = {}) {
  const photoFromStrapi = normalizeStrapiPhoto(strapiPhoto, strapiBaseUrl);
  return photoFromStrapi ?? misPhoto ?? null;
}

function normalizeDocuments(raw, baseUrl) {
  if (!Array.isArray(raw)) return [];

  const documents = [];
  for (const item of raw) {
    let rawUrl;
    let name = '';
    if (typeof item === 'string') {
      rawUrl = item;
    } else if (isPlainObject(item)) {
      rawUrl = item.url;
      if (hasText(item.name)) name = item.name;
      else if (hasText(item.alternativeText)) name = item.alternativeText;
    }

    const url = toAbsoluteHttpUrl(rawUrl, baseUrl);
    if (url) documents.push({ url, name });
  }
  return documents;
}

function normalizeAccreditations(raw) {
  if (!Array.isArray(raw)) return [];
  const result = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const accreditation = {};
    if (typeof item.type === 'string') accreditation.type = item.type;
    if (typeof item.specialty === 'string') accreditation.specialty = item.specialty;
    if (typeof item.validUntil === 'string') accreditation.validUntil = item.validUntil;
    if (Object.keys(accreditation).length > 0) result.push(accreditation);
  }
  return result;
}

function createdAtTime(value) {
  if (typeof value !== 'string' || value.trim() === '') return Number.POSITIVE_INFINITY;
  const time = Date.parse(value);
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
}

/**
 * Оставляет по одному Strapi-врачу на misId — с самой ранней createdAt.
 * Возвращает также количество отброшенных дублей (без персональных данных).
 */
export function selectStrapiByMisId(strapiSpecialists) {
  const byMisId = new Map();
  let duplicates = 0;
  if (!Array.isArray(strapiSpecialists)) return { byMisId, duplicates };

  for (const record of strapiSpecialists) {
    if (!isPlainObject(record)) continue;
    const misId = normalizeMisId(record.misId);
    if (!misId) continue;

    const existing = byMisId.get(misId);
    if (!existing) {
      byMisId.set(misId, record);
      continue;
    }

    duplicates += 1;
    if (createdAtTime(record.createdAt) < createdAtTime(existing.createdAt)) {
      byMisId.set(misId, record);
    }
  }

  return { byMisId, duplicates };
}

function requiredSpecialistFieldsMissing({
  position,
  education,
  accreditations,
  workSchedule,
  receptionHours,
}) {
  return (
    !hasText(position) ||
    !hasRichText(education) ||
    accreditations.length === 0 ||
    !hasText(workSchedule) ||
    !hasText(receptionHours)
  );
}

/**
 * Сливает врачей МИС и Strapi по misId. Источник истины по id — МИС,
 * по заполненным полям — Strapi. Врачи только из Strapi не попадают в ответ.
 */
export function mergeSpecialists(
  misSpecialists,
  strapiSpecialists,
  { misBaseUrl, strapiBaseUrl } = {},
) {
  if (!Array.isArray(misSpecialists) || !Array.isArray(strapiSpecialists)) {
    throw new TypeError('mergeSpecialists: нужны массивы врачей МИС и Strapi');
  }

  const { byMisId } = selectStrapiByMisId(strapiSpecialists);
  const result = [];

  for (const misRecord of misSpecialists) {
    if (!isPlainObject(misRecord)) continue;
    const misId = normalizeMisId(misRecord.id);
    if (!misId) continue;

    const misFullName = hasText(misRecord.name) ? misRecord.name : '';
    const misPhoto = normalizePhoto(misRecord.photo, misBaseUrl);
    const misSpecialties = normalizeMisSpecialties(misRecord);
    const strapiRecord = byMisId.get(misId);

    if (!strapiRecord) {
      result.push({
        id: misRecord.id,
        fullName: misFullName,
        slug: null,
        position: '',
        photo: misPhoto,
        specialties: misSpecialties,
        education: '',
        about: null,
        accreditations: [],
        workSchedule: '',
        receptionHours: '',
        documents: [],
        incomplete: true,
      });
      continue;
    }

    const fullName = hasText(strapiRecord.fullName)
      ? strapiRecord.fullName
      : misFullName;
    const position = hasText(strapiRecord.position) ? strapiRecord.position : '';
    const strapiSpecialties = normalizeStrapiSpecialties(strapiRecord.specialties);
    const education = typeof strapiRecord.education === 'string' ? strapiRecord.education : '';
    const about = typeof strapiRecord.about === 'string' ? strapiRecord.about : null;
    const accreditations = normalizeAccreditations(strapiRecord.accreditations);
    const workSchedule = hasText(strapiRecord.workSchedule)
      ? strapiRecord.workSchedule
      : '';
    const receptionHours = hasText(strapiRecord.receptionHours)
      ? strapiRecord.receptionHours
      : '';

    result.push({
      id: misRecord.id,
      fullName,
      slug: hasText(strapiRecord.slug) ? strapiRecord.slug : null,
      position,
      photo: selectSpecialistPhoto({
        strapiPhoto: strapiRecord.photo,
        misPhoto,
        strapiBaseUrl,
      }),
      specialties:
        strapiSpecialties.length > 0 ? strapiSpecialties : misSpecialties,
      education,
      about,
      accreditations,
      workSchedule,
      receptionHours,
      documents: normalizeDocuments(strapiRecord.documents, strapiBaseUrl),
      incomplete: requiredSpecialistFieldsMissing({
        position,
        education,
        accreditations,
        workSchedule,
        receptionHours,
      }),
    });
  }

  return result;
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

function matchesSpecialistSearch(specialist, searchLower) {
  const fields = [
    specialist?.fullName,
    specialist?.position,
    ...(Array.isArray(specialist?.specialties) ? specialist.specialties : []),
  ];
  return fields.some(
    (field) =>
      typeof field === 'string' && field.toLowerCase().includes(searchLower),
  );
}

export function filterSpecialists(specialists, query = {}) {
  let filtered = (Array.isArray(specialists) ? specialists : []).slice();

  const searchLower = singleQueryValue(query.search).trim().toLowerCase();
  if (searchLower) {
    filtered = filtered.filter((specialist) =>
      matchesSpecialistSearch(specialist, searchLower),
    );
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
