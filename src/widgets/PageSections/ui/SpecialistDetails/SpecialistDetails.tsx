import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { specialistApi } from "@/entities/Specialist";
import type { Accreditation, Specialist, SpecialistDocument } from "@/entities/Specialist";
import doctorPlaceholder from "@/shared/assets/images/doctorPlaceholder.jpg";
import { getRouteSpecialist, getRouteSpecialists } from "@/shared/const/router";
import { formatDate } from "@/shared/lib/dateFormatter";
import { Button } from "@/shared/ui/Button";
import { Heading } from "@/shared/ui/Heading";
import { Link } from "@/shared/ui/Link";
import { Loader } from "@/shared/ui/Loader";
import { MarkdownRenderer } from "@/shared/ui/MarkdownRenderer";
import { Section } from "@/shared/ui/Section";
import { SignUpModal } from "@/widgets/SignUpModal";

const FALLBACK_TEXT = "Информация уточняется";

const hasText = (value?: string | null): value is string =>
    typeof value === "string" && value.trim().length > 0;

const getAccreditationTypeLabel = (type?: Accreditation["type"]) => {
    switch (type) {
        case "accreditation":
            return "Аккредитация";
        case "certificate":
            return "Сертификат";
        default:
            return "Документ";
    }
};

const isValidDate = (value: string) => !Number.isNaN(Date.parse(value));

const formatValidUntil = (value?: string) => {
    if (!hasText(value)) return FALLBACK_TEXT;
    if (!isValidDate(value)) return value;
    return formatDate(value, "DD.MM.YYYY");
};

const isPdf = (document: SpecialistDocument) => /\.pdf(\?|#|$)/i.test(document.url);

type LoadStatus = "loading" | "success" | "notFound" | "error";

interface SpecialistLoadState {
    id?: string;
    status: LoadStatus;
    specialist: Specialist | null;
}

export const SpecialistDetails = () => {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const [isSignUpOpen, setIsSignUpOpen] = useState(false);
    const [loadState, setLoadState] = useState<SpecialistLoadState>({
        status: "loading",
        specialist: null,
    });

    useEffect(() => {
        if (!id) return;

        let cancelled = false;

        const loadSpecialist = async () => {
            try {
                if (/^\d+$/.test(id)) {
                    const specialist = await specialistApi.getSpecialistById(id);
                    if (cancelled) return;
                    setLoadState({
                        id,
                        status: specialist ? "success" : "notFound",
                        specialist,
                    });
                    return;
                }

                const specialist = await specialistApi.getSpecialistBySlug(id);
                if (cancelled) return;
                if (!specialist) {
                    setLoadState({ id, status: "notFound", specialist: null });
                    return;
                }

                navigate(getRouteSpecialist(specialist.id), { replace: true });
            } catch {
                if (!cancelled) {
                    setLoadState({ id, status: "error", specialist: null });
                }
            }
        };

        void loadSpecialist();

        return () => {
            cancelled = true;
        };
    }, [id, navigate]);

    const isLoading = Boolean(id) &&
        (loadState.id !== id || loadState.status === "loading");
    const hasCurrentState = Boolean(id) && loadState.id === id;

    if (isLoading) {
        return <div className="w-full h-full flex justify-center items-center"><Loader /></div>;
    }

    if (hasCurrentState && loadState.status === "error") {
        return (
            <>
                <Helmet>
                    <title>Ошибка загрузки | Специалисты | Тело и дух</title>
                    <meta name="robots" content="noindex" />
                </Helmet>
                <div className="w-full h-full flex justify-center items-center py-[100px] px-[24px]">
                    <p className="font-p-md text-text-secondary text-center">
                        Не удалось загрузить информацию о враче. Попробуйте обновить страницу позже.
                    </p>
                </div>
            </>
        );
    }

    const specialist = hasCurrentState && loadState.status === "success"
        ? loadState.specialist
        : null;

    if (!specialist) {
        return (
            <>
                <Helmet>
                    <title>Врач не найден | Специалисты | Тело и дух</title>
                    <meta name="robots" content="noindex" />
                </Helmet>
                <div className="w-full h-full flex justify-center items-center py-[100px] px-[24px]">
                    <p className="font-p-md text-text-secondary text-center">Врач не найден</p>
                </div>
            </>
        );
    }

    const specialtyNames = (specialist.specialties ?? []).filter(hasText);
    const position = hasText(specialist.position) ? specialist.position : null;
    const education = hasText(specialist.education) ? specialist.education : null;
    const about = hasText(specialist.about) ? specialist.about : null;
    const workSchedule = hasText(specialist.workSchedule) ? specialist.workSchedule : null;
    const receptionHours = hasText(specialist.receptionHours) ? specialist.receptionHours : null;
    const accreditations = specialist.accreditations ?? [];
    const documents = specialist.documents ?? [];

    const description = [
        specialist.fullName,
        position,
        specialtyNames.length > 0 ? specialtyNames.join(", ") : null,
        "Клиника «Тело и дух»",
    ]
        .filter(Boolean)
        .join(" — ");
    const canonical = `${window.location.origin}${getRouteSpecialist(specialist.id)}`;

    return (
        <>
            <Helmet>
                <title>{`${specialist.fullName} | Специалисты | Тело и дух`}</title>
                <meta name="description" content={description} />
                <meta
                    name="keywords"
                    content={`${specialist.fullName}, ${specialtyNames.join(", ")}, врачи клиники, специалисты, тело и дух`}
                />
                <link rel="canonical" href={canonical} />
            </Helmet>

            <Section
                SectionClassName="pt-[100px] pb-[60px] max-xl:pt-[50px] max-md:pt-[25px] max-xl:pb-[30px] max-md:pb-[16px] px-[48px] max-md:px-[24px]"
                ContainerClassName="flex flex-col gap-[40px]"
                role="region"
                aria-label="specialist-details"
            >
                <Link
                    text="Все специалисты"
                    href={getRouteSpecialists()}
                    className="self-start"
                    openInNewTab={false}
                />

                <div className="flex flex-col xl:flex-row gap-[40px] max-md:gap-[20px]">
                    <div className="w-full xl:w-[500px] h-[600px] max-md:h-[360px] overflow-hidden bg-background-secondary rounded-[5px] shrink-0">
                        <img
                            src={specialist.photo || doctorPlaceholder}
                            alt={specialist.fullName}
                            className="w-full h-full object-cover object-top"
                        />
                    </div>

                    <div className="flex flex-col gap-[24px] grow">
                        <Heading level={1} subtitle="Специалист клиники">{specialist.fullName}</Heading>

                        <Button
                            theme="default"
                            text="Записаться"
                            onClick={() => setIsSignUpOpen(true)}
                            className="self-start"
                        />

                        {specialist.incomplete && (
                            <p
                                role="status"
                                className="self-start rounded-[5px] bg-background-secondary px-[16px] py-[12px] font-p-sm text-text-secondary"
                            >
                                Данные заполняются. Запись к врачу доступна.
                            </p>
                        )}

                        <div className="flex flex-col gap-[8px]">
                            <p className="font-lbl text-accent uppercase">Должность</p>
                            <p className="font-p-md text-text-primary">
                                {position ?? FALLBACK_TEXT}
                            </p>
                        </div>

                        {specialtyNames.length > 0 && (
                            <div className="flex flex-col gap-[12px]">
                                <p className="font-lbl text-accent uppercase">Специальности</p>
                                <div className="flex flex-wrap gap-[10px]">
                                    {specialtyNames.map((name) => (
                                        <span
                                            key={name}
                                            className="px-[16px] py-[10px] bg-accent rounded-[5px] font-lbl text-background leading-tight uppercase"
                                        >
                                            {name}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-[24px]">
                            <div className="flex flex-col gap-[8px]">
                                <p className="font-lbl text-accent uppercase">График работы</p>
                                <p className="font-p-md text-text-primary whitespace-pre-line">
                                    {workSchedule ?? FALLBACK_TEXT}
                                </p>
                            </div>
                            <div className="flex flex-col gap-[8px]">
                                <p className="font-lbl text-accent uppercase">Часы приёма</p>
                                <p className="font-p-md text-text-primary whitespace-pre-line">
                                    {receptionHours ?? FALLBACK_TEXT}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>
            </Section>

            {about && (
                <Section
                    SectionClassName="pb-[60px] max-xl:pb-[30px] max-md:pb-[16px] px-[48px] max-md:px-[24px]"
                    ContainerClassName="flex flex-col gap-[40px] max-md:gap-[20px]"
                    role="region"
                    aria-label="specialist-about"
                >
                    <div className="flex flex-col gap-[16px]">
                        <h2 className="font-h2 text-heading uppercase">О враче</h2>
                        <MarkdownRenderer content={about} />
                    </div>
                </Section>
            )}

            <Section
                SectionClassName="pb-[60px] max-xl:pb-[30px] max-md:pb-[16px] px-[48px] max-md:px-[24px]"
                ContainerClassName="flex flex-col gap-[40px] max-md:gap-[20px]"
                role="region"
                aria-label="specialist-education"
            >
                <div className="flex flex-col gap-[16px]">
                    <h2 className="font-h2 text-heading uppercase">Образование</h2>
                    {education ? (
                        <MarkdownRenderer content={education} />
                    ) : (
                        <p className="font-p-md text-text-primary">{FALLBACK_TEXT}</p>
                    )}
                </div>
            </Section>

            <Section
                SectionClassName="pb-[60px] max-xl:pb-[30px] max-md:pb-[16px] px-[48px] max-md:px-[24px]"
                ContainerClassName="flex flex-col gap-[40px] max-md:gap-[20px]"
                role="region"
                aria-label="specialist-accreditations"
            >
                <div className="flex flex-col gap-[16px]">
                    <h2 className="font-h2 text-heading uppercase">Аккредитации и сертификаты</h2>
                    {accreditations.length > 0 ? (
                        <ul className="flex flex-col gap-[16px]">
                            {accreditations.map((accreditation, index) => (
                                <li
                                    key={accreditation.id ?? index}
                                    className="flex flex-col gap-[4px] p-[20px] rounded-[5px] bg-background-secondary"
                                >
                                    <span className="font-lbl text-accent uppercase">
                                        {getAccreditationTypeLabel(accreditation.type)}
                                    </span>
                                    <span className="font-p-md text-text-primary">
                                        {hasText(accreditation.specialty) ? accreditation.specialty : FALLBACK_TEXT}
                                    </span>
                                    <span className="font-p-sm text-text-secondary">
                                        Действует до: {formatValidUntil(accreditation.validUntil)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="font-p-md text-text-primary">{FALLBACK_TEXT}</p>
                    )}
                </div>
            </Section>

            {documents.length > 0 && (
                <Section
                    SectionClassName="pb-[100px] max-xl:pb-[50px] max-md:pb-[30px] px-[48px] max-md:px-[24px]"
                    ContainerClassName="flex flex-col gap-[40px] max-md:gap-[20px]"
                    role="region"
                    aria-label="specialist-documents"
                >
                    <div className="flex flex-col gap-[16px]">
                        <h2 className="font-h2 text-heading uppercase">Документы</h2>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-[24px] max-md:gap-[12px]">
                            {documents.map((doc, index) => {
                                const documentUrl = doc.url;
                                const documentName = doc.name || "Документ врача";

                                if (isPdf(doc)) {
                                    return (
                                        <a
                                            key={`${documentUrl}-${index}`}
                                            href={documentUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="flex flex-col justify-between gap-[16px] p-[20px] min-h-[140px] rounded-[5px] bg-background-secondary hover:bg-accent hover:text-background transition-colors"
                                        >
                                            <span className="font-lbl text-accent uppercase">PDF</span>
                                            <span className="font-p-sm break-words">{documentName}</span>
                                        </a>
                                    );
                                }

                                return (
                                    <a
                                        key={`${documentUrl}-${index}`}
                                        href={documentUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="block overflow-hidden rounded-[5px] bg-background-secondary"
                                    >
                                        <img
                                            src={documentUrl}
                                            alt={documentName}
                                            className="w-full h-[200px] object-cover"
                                            loading="lazy"
                                        />
                                    </a>
                                );
                            })}
                        </div>
                    </div>
                </Section>
            )}

            <SignUpModal
                isOpen={isSignUpOpen}
                onClose={() => setIsSignUpOpen(false)}
                specialistData={specialist}
            />
        </>
    );
};
