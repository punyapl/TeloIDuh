import axios from "axios";
import { getPreviewSecret } from "@/shared/lib/preview";
import { API_BASE_URL, buildApiUrl } from "./apiUrl";
import type {
    CreateAppointmentRequest,
    CreateAppointmentResponse,
    DoctorResponse,
    DoctorsResponse,
    GetCachedServicesParams,
    GetDoctorsParams,
    GetScheduleParams,
    GetServicesParams,
    GroupsStructureResponse,
    PatientLookupResponse,
    ScheduleResponse,
    ServicesResponse,
} from "./types";

const apiClient = axios.create({
    baseURL: API_BASE_URL,
    headers: {
        "Content-Type": "application/json",
    },
});

apiClient.interceptors.response.use(
    (response) => response,
    (error) => {
        if (error.response) {
            return Promise.reject(error.response.data);
        }
        if (error.request) {
            return Promise.reject({
                status: "error",
                error: {
                    type: "network_error",
                    message: "Network error occurred",
                },
            });
        }
        return Promise.reject({
            status: "error",
            error: {
                type: "unknown_error",
                message: error.message,
            },
        });
    },
);

const unwrap = <T extends { status: string }>(data: T): T => {
    if (data?.status === "success") {
        return data;
    }
    throw data;
};

export const getDoctors = async (
    params?: GetDoctorsParams,
): Promise<DoctorsResponse> => {
    const response = await apiClient.get<DoctorsResponse>("/specialists", { params });
    return unwrap(response.data);
};

export const getDoctorById = async (
    id: string | number,
): Promise<DoctorResponse> => {
    const response = await apiClient.get<DoctorResponse>(
        `/specialists/${encodeURIComponent(String(id))}`,
    );
    return unwrap(response.data);
};

export const getServices = async (
    params?: GetServicesParams,
): Promise<ServicesResponse> => {
    const response = await apiClient.get<ServicesResponse>("/eventTypeList", { params });
    return unwrap(response.data);
};

export const getCachedServices = async (
    params?: GetCachedServicesParams,
): Promise<ServicesResponse> => {
    const response = await apiClient.get<ServicesResponse>("/getCachedServices", { params });
    return unwrap(response.data);
};

export const getGroupsStructure = async (): Promise<GroupsStructureResponse> => {
    const response = await apiClient.get<GroupsStructureResponse>("/getGroupsStructure");
    return unwrap(response.data);
};

export const getSchedule = async (
    params?: GetScheduleParams,
): Promise<ScheduleResponse> => {
    const response = await apiClient.get<ScheduleResponse>("/schedule", { params });
    return unwrap(response.data);
};

export const createAppointment = async (
    appointmentData: CreateAppointmentRequest,
): Promise<CreateAppointmentResponse["data"]> => {
    const response = await apiClient.post<CreateAppointmentResponse>("/create", appointmentData);
    return unwrap(response.data).data;
};

export const lookupPatient = async (
    phone: string,
): Promise<PatientLookupResponse["data"]> => {
    const response = await apiClient.post<PatientLookupResponse>("/patient/lookup", {
        phone,
    });
    return unwrap(response.data).data;
};

export const verifyPreviewSession = async (
    secret: string,
    signal?: AbortSignal,
): Promise<boolean> => {
    if (!secret) return false;

    try {
        const response = await fetch(buildApiUrl("/preview/session"), {
            cache: "no-store",
            headers: {
                Accept: "application/json",
                "X-Preview-Secret": secret,
            },
            signal,
        });
        if (!response.ok) return false;

        const payload: { status?: string; data?: { preview?: boolean } } =
            await response.json();
        return payload.status === "success" && payload.data?.preview === true;
    } catch {
        return false;
    }
};

export type PreviewContentResource = "news-articles" | "promotions" | "vacancies";

export const getPreviewContentBySlug = async <T>(
    resource: PreviewContentResource,
    slug: string,
): Promise<T | null> => {
    const secret = getPreviewSecret();
    if (!secret) throw new Error("Preview session is not authorized");

    const query = new URLSearchParams({ slug }).toString();
    const response = await fetch(buildApiUrl(`/preview/${resource}?${query}`), {
        cache: "no-store",
        headers: {
            Accept: "application/json",
            "X-Preview-Secret": secret,
        },
    });
    if (!response.ok) throw new Error(`Failed to fetch preview: ${response.status}`);

    const payload: { data?: T[] } = await response.json();
    return payload.data?.[0] ?? null;
};
