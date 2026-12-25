import { useEffect, useMemo, useState } from "react";
import {
    getCachedServices,
    getGroupsStructure,
    type Service,
    type ServiceGroup,
} from "@/shared/api";
import { Accordion } from "@/shared/ui/Accordion";
import { Loader } from "@/shared/ui/Loader";
import { SearchInput } from "@/shared/ui/SearchInput";
import { Section } from "@/shared/ui/Section";
import { ServiceCard } from "@/widgets/ServiceCard";

const normalizeSearch = (value: string) => value.trim().toLowerCase();
const UNGROUPED_GROUP_ID = -1;
const UNGROUPED_GROUP_NAME = "Прочее";

const getServiceGroupId = (service: Service) =>
    service.group?.id ?? UNGROUPED_GROUP_ID;

const matchesSearch = (service: Service, search: string) => {
    const fields = [
        service.name,
        service.category,
        service.group?.name,
        service.group?.subgroup?.name,
    ];
    return fields.some(
        (field) => typeof field === "string" && field.toLowerCase().includes(search),
    );
};

export const ServiceList = () => {
    const [groups, setGroups] = useState<ServiceGroup[]>([]);
    const [services, setServices] = useState<Service[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [hasError, setHasError] = useState(false);
    const [search, setSearch] = useState("");

    useEffect(() => {
        let cancelled = false;

        Promise.all([getGroupsStructure(), getCachedServices()])
            .then(([groupsResponse, servicesResponse]) => {
                if (cancelled) return;
                setGroups(groupsResponse.data.groups);
                setServices(servicesResponse.data.list);
            })
            .catch((error) => {
                if (cancelled) return;
                console.error("Error loading services:", error);
                setHasError(true);
            })
            .finally(() => {
                if (!cancelled) setIsLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, []);

    const normalizedSearch = normalizeSearch(search);
    const isSearching = normalizedSearch.length > 0;

    const filteredServices = useMemo(
        () => services.filter((service) => matchesSearch(service, normalizedSearch)),
        [normalizedSearch, services],
    );

    const displayGroups = useMemo<ServiceGroup[]>(() => {
        const ungroupedCount = services.filter((service) => !service.group).length;
        if (ungroupedCount === 0) return groups;

        return [
            ...groups,
            {
                id: UNGROUPED_GROUP_ID,
                ids: [UNGROUPED_GROUP_ID],
                name: UNGROUPED_GROUP_NAME,
                servicesCount: ungroupedCount,
                hasSubgroups: false,
            },
        ];
    }, [groups, services]);

    const renderCards = (items: Service[]) => (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-[30px] max-md:gap-[16px]">
            {items.map((service, index) => (
                <div key={service.id} className="flex items-center justify-center">
                    <ServiceCard
                        service={service}
                        index={String(index + 1).padStart(2, "0")}
                    />
                </div>
            ))}
        </div>
    );

    const renderGroupContent = (group: ServiceGroup) => {
        const groupIds = group.ids?.length > 0 ? group.ids : [group.id];
        const groupServices = services.filter((service) =>
            groupIds.includes(getServiceGroupId(service)),
        );
        const directServices = groupServices.filter(
            (service) => !service.group?.subgroup,
        );

        if (groupServices.length === 0) {
            return (
                <p className="font-p-md text-text-secondary">
                    Услуги уточняются
                </p>
            );
        }

        return (
            <div className="flex flex-col gap-[40px] max-md:gap-[24px]">
                {directServices.length > 0 && renderCards(directServices)}

                {group.subgroups?.map((subgroup) => {
                    const subgroupServices = groupServices.filter(
                        (service) => service.group?.subgroup?.id === subgroup.id,
                    );
                    if (subgroupServices.length === 0) return null;

                    return (
                        <div key={subgroup.id} className="flex flex-col gap-[20px]">
                            <h4 className="font-h4 text-heading uppercase">
                                {subgroup.name}
                            </h4>
                            {renderCards(subgroupServices)}
                        </div>
                    );
                })}
            </div>
        );
    };

    return (
        <Section
            SectionClassName="pb-[100px] max-xl:pb-[50px] px-[48px] max-md:px-[24px]"
            ContainerClassName="flex flex-col gap-[60px] max-md:gap-[40px]"
            role="region"
            aria-label="service-list"
        >
            <SearchInput
                className="self-start max-w-[468px]"
                placeholder="Поиск услуги..."
                onChange={setSearch}
            />

            {isLoading ? (
                <div className="w-full flex justify-center py-[60px]">
                    <Loader />
                </div>
            ) : hasError ? (
                <p className="font-p-md text-text-secondary text-center">
                    Не удалось загрузить услуги. Попробуйте обновить страницу позже.
                </p>
            ) : isSearching ? (
                filteredServices.length > 0 ? (
                    renderCards(filteredServices)
                ) : (
                    <p className="font-p-md text-text-secondary text-center">
                        Ничего не найдено
                    </p>
                )
            ) : displayGroups.length > 0 ? (
                <Accordion
                    items={displayGroups.map((group, index) => ({
                        id: String(group.id),
                        index: String(index + 1).padStart(2, "0"),
                        title: group.name.trim(),
                        children: renderGroupContent(group),
                    }))}
                />
            ) : (
                <p className="font-p-md text-text-secondary text-center">
                    Ничего не найдено
                </p>
            )}
        </Section>
    );
};
