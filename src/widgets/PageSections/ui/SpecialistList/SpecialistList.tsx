import type { Specialist } from "@/entities/Specialist";
import doctorPlaceholder from '@/shared/assets/images/doctorPlaceholder.jpg'
import { Section } from "@/shared/ui/Section"
import { SpecialistCard } from "@/widgets/SpecialistCard";
import { useEffect, useState, useCallback } from "react";
import { specialistApi } from "@/entities/Specialist";
import { getFormattedIndex } from "@/shared/lib/getFormattedIndex";


export const SpecialistList = () => {
    const [specialists, setSpecialists] = useState<Specialist[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [hasMore, setHasMore] = useState(false);
    const [hasError, setHasError] = useState(false);
    const [search, setSearch] = useState("");

    const loadSpecialists = useCallback(async (currentSearch: string, offset: number, append: boolean) => {
        setIsLoading(true);
        setHasError(false);
        try {
            const { data: newSpecialists, meta } = await specialistApi.getSpecialists(9, offset, currentSearch || undefined);
            setSpecialists((prev) => (append ? [...prev, ...newSpecialists] : newSpecialists));
            setHasMore(meta.pagination.hasMore);
        } catch (e) {
            console.error('Error loading specialists:', e);
            setHasError(true);
            setHasMore(false);
        } finally {
            setIsLoading(false);
        }
    }, []);

    const handleLoadMore = () => {
        if (isLoading) return;
        loadSpecialists(search, specialists.length, true);
    };

    // первичная загрузка
    useEffect(() => {
        let cancelled = false;

        const loadInitialSpecialists = async () => {
            try {
                const { data: newSpecialists, meta } = await specialistApi.getSpecialists(9, 0);
                if (cancelled) return;
                setSpecialists(newSpecialists);
                setHasMore(meta.pagination.hasMore);
                setHasError(false);
            } catch (e) {
                if (cancelled) return;
                console.error('Error loading specialists:', e);
                setHasError(true);
                setHasMore(false);
            } finally {
                if (!cancelled) setIsLoading(false);
            }
        };

        void loadInitialSpecialists();

        return () => {
            cancelled = true;
        };
    }, []);

    const showEmpty = !isLoading && specialists.length === 0;

    return (
        <Section
            SectionClassName="pb-[100px] max-xl:pb-[50px] px-[48px] max-md:px-[24px]"
            ContainerClassName="flex flex-col gap-[60px] max-md:gap-[40px]"
            role="region"
            aria-label="specialist-list"
        >
            {hasError && specialists.length === 0 ? (
                <p className="font-p-md text-text-secondary text-center">
                    Не удалось загрузить специалистов. Попробуйте обновить страницу позже.
                </p>
            ) : showEmpty ? (
                <p className="font-p-md text-text-secondary text-center">
                    Ничего не найдено
                </p>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-[30px] gap-y-[60px] max-md:gap-x-[16px] max-md:gap-y-[30px]">
                    {specialists.map((specialist, i) => (
                        <div className="flex items-center justify-center" key={specialist.id}>
                            <SpecialistCard
                                image={specialist.photo ?? doctorPlaceholder}
                                specialty={specialist.specialties.join(", ")}
                                name={specialist.fullName}
                                index={getFormattedIndex(i)}
                                id={specialist.id}
                                specialistData={specialist}
                                incomplete={specialist.incomplete}
                            />
                        </div>
                    ))}
                </div>
            )}

            {hasMore && (
                <button
                    onClick={handleLoadMore}
                    disabled={isLoading}
                    className="px-8 py-3 rounded-xl border border-border text-text-secondary font-p-md hover:border-primary hover:text-primary-dark transition-colors disabled:opacity-50"
                >
                    {isLoading ? 'Загружаем...' : 'Показать ещё'}
                </button>
            )}

        </Section>
    );
};
