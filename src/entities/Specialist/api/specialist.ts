import type { Specialist, StrapiCollectionResponse, StrapiSingleResponse } from '../types';
import { buildUrl } from '@/shared/lib/buildApiUrl/BuildApiUrl';
import { isPreviewMode } from '@/shared/lib/preview';

interface GetSpecialistsResult {
    data: Specialist[];
    meta: {
        pagination: {
            total: number;
            hasMore: boolean;
        };
    };
}

const normalizeSpecialist = (specialist: Specialist): Specialist => ({
    ...specialist,
    photo: specialist.photo
        ? { ...specialist.photo, alternativeText: specialist.photo.alternativeText ?? undefined }
        : null,
});

export const specialistApi = {
    async getSpecialists(
        limit: number,
        offset: number,
        search?: string
    ): Promise<GetSpecialistsResult> {
        const url = buildUrl(`${__STRAPI_URL__}/api/specialists`, {
            'populate[photo]': 'true',
            'populate[specialties]': 'true',
            'pagination[start]': offset,
            'pagination[limit]': limit,
            ...(search && { 'filters[name][$containsi]': search }),
            ...(isPreviewMode() && { status: 'draft' }),
        });

        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to fetch specialists: ${res.status}`);

        const json: StrapiCollectionResponse<Specialist> = await res.json();

        const data = json.data.map(normalizeSpecialist);
        const total = json.meta.pagination.total;

        return {
            data: data,
            meta: {
                pagination: {
                    total,
                    hasMore: offset + limit < total,
                },
            },
        };
    },

    async getSpecialistBySlug(slug: string): Promise<Specialist | null> {
        const url = buildUrl(`${__STRAPI_URL__}/api/specialists`, {
            'filters[slug][$eq]': slug,
            'populate[photo]': 'true',
            'populate[specialties]': 'true',
            'populate[accreditations]': 'true',
            'populate[documents]': 'true',
            ...(isPreviewMode() && { status: 'draft' }),
        });

        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to fetch specialist: ${res.status}`);

        const json: StrapiCollectionResponse<Specialist> = await res.json();
        const specialist = json.data?.[0];

        return specialist ? normalizeSpecialist(specialist) : null;
    },
};
