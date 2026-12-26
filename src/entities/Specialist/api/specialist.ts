import { buildApiUrl, getDoctorById, getDoctors } from '@/shared/api';
import type { DoctorAccreditation, DoctorDocument } from '@/shared/api';
import { getStrapiMediaUrl } from '@/shared/lib/getStrapiMediaUrl';
import { getPreviewSecret, isPreviewMode } from '@/shared/lib/preview';
import type { Specialist } from '../types';

interface GetSpecialistsResult {
    data: Specialist[];
    meta: {
        pagination: {
            total: number;
            hasMore: boolean;
        };
    };
}

interface StrapiMedia {
    url?: string | null;
    name?: string | null;
    alternativeText?: string | null;
}

interface StrapiSpecialty {
    name?: string | null;
}

interface StrapiAccreditation {
    id?: number;
    type?: string | null;
    specialty?: string | null;
    validUntil?: string | null;
}

interface StrapiSpecialist {
    misId?: string | number | null;
    fullName?: string | null;
    slug?: string | null;
    position?: string | null;
    photo?: StrapiMedia | null;
    specialties?: Array<StrapiSpecialty | string> | null;
    education?: string | null;
    about?: string | null;
    accreditations?: StrapiAccreditation[] | null;
    workSchedule?: string | null;
    receptionHours?: string | null;
    documents?: StrapiMedia[] | null;
}

interface StrapiSpecialistsResponse {
    data?: StrapiSpecialist[];
    meta?: {
        pagination?: {
            total?: number;
        };
    };
}

const hasText = (value: unknown): value is string =>
    typeof value === 'string' && value.trim().length > 0;

const hasRichText = (value: unknown): boolean =>
    typeof value === 'string' &&
    value
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;|&#160;|&#xa0;/gi, '')
        .trim().length > 0;

const mapAccreditations = (
    items?: StrapiAccreditation[] | null,
): DoctorAccreditation[] => {
    if (!Array.isArray(items)) return [];

    return items
        .map((item) => {
            const result: DoctorAccreditation = {};
            if (typeof item.id === 'number') result.id = item.id;
            if (hasText(item.type)) result.type = item.type;
            if (hasText(item.specialty)) result.specialty = item.specialty;
            if (hasText(item.validUntil)) result.validUntil = item.validUntil;
            return result;
        })
        .filter((item) => Object.keys(item).length > 0);
};

const resolveStrapiMediaUrl = (media?: StrapiMedia | null): string => {
    if (!media || !hasText(media.url)) return '';

    return getStrapiMediaUrl({
        url: media.url,
        name: hasText(media.name) ? media.name : '',
        alternativeText: hasText(media.alternativeText) ? media.alternativeText : undefined,
    }, '');
};

const mapDocuments = (items?: StrapiMedia[] | null): DoctorDocument[] => {
    if (!Array.isArray(items)) return [];

    return items.flatMap((item) => {
        const url = resolveStrapiMediaUrl(item);
        if (!url) return [];

        return [{
            url,
            name: hasText(item.name)
                ? item.name
                : hasText(item.alternativeText)
                    ? item.alternativeText
                    : '',
        }];
    });
};

const mapStrapiSpecialist = (item: StrapiSpecialist): Specialist | null => {
    const misId = item.misId === null || item.misId === undefined
        ? ''
        : String(item.misId).trim();
    if (!misId) return null;

    const specialties = Array.isArray(item.specialties)
        ? item.specialties
            .map((specialty) => typeof specialty === 'string' ? specialty : specialty.name)
            .filter(hasText)
        : [];
    const accreditations = mapAccreditations(item.accreditations);
    const position = hasText(item.position) ? item.position : '';
    const education = typeof item.education === 'string' ? item.education : '';
    const workSchedule = hasText(item.workSchedule) ? item.workSchedule : '';
    const receptionHours = hasText(item.receptionHours) ? item.receptionHours : '';

    return {
        id: misId,
        fullName: hasText(item.fullName) ? item.fullName : '',
        slug: hasText(item.slug) ? item.slug : null,
        position,
        photo: resolveStrapiMediaUrl(item.photo) || null,
        specialties,
        education,
        about: typeof item.about === 'string' ? item.about : null,
        accreditations,
        workSchedule,
        receptionHours,
        documents: mapDocuments(item.documents),
        incomplete:
            !position ||
            !hasRichText(education) ||
            accreditations.length === 0 ||
            !workSchedule ||
            !receptionHours,
    };
};

const getPreviewSpecialistsUrl = (
    params: Record<string, string | number | undefined>,
) => {
    const search = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined) search.set(key, String(value));
    });
    const query = search.toString();
    return buildApiUrl(`/preview/specialists${query ? `?${query}` : ''}`);
};

const fetchPreviewSpecialists = async (
    params: Record<string, string | number | undefined>,
): Promise<StrapiSpecialist[]> => {
    const secret = getPreviewSecret();
    if (!secret) throw new Error('Preview session is not authorized');

    const res = await fetch(getPreviewSpecialistsUrl(params), {
        cache: 'no-store',
        headers: {
            Accept: 'application/json',
            'X-Preview-Secret': secret,
        },
    });
    if (!res.ok) throw new Error(`Failed to fetch specialists: ${res.status}`);

    const json: StrapiSpecialistsResponse = await res.json();
    return Array.isArray(json.data) ? json.data : [];
};

const getPreviewSpecialists = async (
    limit: number,
    offset: number,
    search?: string,
): Promise<GetSpecialistsResult> => {
    const res = await fetch(getPreviewSpecialistsUrl({
        limit,
        offset,
        search: search || undefined,
    }), {
        cache: 'no-store',
        headers: {
            Accept: 'application/json',
            'X-Preview-Secret': getPreviewSecret(),
        },
    });
    if (!res.ok) throw new Error(`Failed to fetch specialists: ${res.status}`);

    const json: StrapiSpecialistsResponse = await res.json();
    const data = (json.data ?? []).map(mapStrapiSpecialist).filter(
        (specialist): specialist is Specialist => specialist !== null,
    );
    const total = json.meta?.pagination?.total ?? data.length;

    return {
        data,
        meta: {
            pagination: {
                total,
                hasMore: offset + limit < total,
            },
        },
    };
};

const getPreviewSpecialistBySlug = async (slug: string): Promise<Specialist | null> => {
    const items = await fetchPreviewSpecialists({ slug });
    const specialist = items[0];
    return specialist ? mapStrapiSpecialist(specialist) : null;
};

const getPreviewSpecialistById = async (id: string): Promise<Specialist | null> => {
    const items = await fetchPreviewSpecialists({ misId: id });
    const specialist = items[0];
    return specialist ? mapStrapiSpecialist(specialist) : null;
};

const isNotFoundError = (error: unknown): boolean => {
    if (error === null || typeof error !== 'object') return false;
    const response = error as { error?: { type?: string } };
    return response.error?.type === 'not_found';
};

export const specialistApi = {
    async getSpecialists(
        limit: number,
        offset: number,
        search?: string,
    ): Promise<GetSpecialistsResult> {
        if (isPreviewMode()) {
            return getPreviewSpecialists(limit, offset, search);
        }

        const page = Math.floor(offset / limit) + 1;
        const response = await getDoctors({
            limit,
            page,
            ...(search ? { search } : {}),
        });

        return {
            data: response.data.list,
            meta: {
                pagination: {
                    total: response.data.meta.total,
                    hasMore: response.data.meta.hasMore,
                },
            },
        };
    },

    async getSpecialistById(id: string | number): Promise<Specialist | null> {
        if (isPreviewMode()) {
            try {
                const previewSpecialist = await getPreviewSpecialistById(String(id));
                if (previewSpecialist) return previewSpecialist;
            } catch {
                // Если Strapi недоступна в режиме предпросмотра, остаётся опубликованная версия из прокси.
            }
        }

        try {
            const response = await getDoctorById(id);
            return response.data;
        } catch (error) {
            if (isNotFoundError(error)) return null;
            throw error;
        }
    },

    async getSpecialistBySlug(slug: string): Promise<Specialist | null> {
        if (isPreviewMode()) {
            try {
                const previewSpecialist = await getPreviewSpecialistBySlug(slug);
                if (previewSpecialist) return previewSpecialist;
            } catch {
                // Для опубликованного врача slug можно разрешить и без ответа Strapi.
            }
        }

        const response = await getDoctors();
        return response.data.list.find((specialist) => specialist.slug === slug) ?? null;
    },
};
