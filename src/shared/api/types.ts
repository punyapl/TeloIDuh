export interface PageMeta {
    hasMore: boolean;
    limit: number;
    page: number;
    total: number;
}

export interface DoctorAccreditation {
    id?: number;
    type?: string;
    specialty?: string;
    validUntil?: string;
}

export interface DoctorDocument {
    url: string;
    name: string;
}

export interface Doctor {
    id: number | string;
    fullName: string;
    slug: string | null;
    position: string;
    photo: string | null;
    specialties: string[];
    education: string;
    about?: string | null;
    accreditations: DoctorAccreditation[];
    workSchedule: string;
    receptionHours: string;
    documents: DoctorDocument[];
    incomplete: boolean;
}

export interface DoctorsResponse {
    status: string;
    data: {
        list: Doctor[];
        meta: PageMeta;
    };
}

export interface DoctorResponse {
    status: string;
    data: Doctor;
}

export interface Service {
    id: number;
    name: string;
    price: number | null;
    category: string;
    duration: number | null;
    group: {
        id: number;
        name: string;
        subgroup?: {
            id: string;
            name: string;
        };
    } | null;
    serviceList?: string[];
}

export interface ServicesResponse {
    status: string;
    data: {
        list: Service[];
        meta: PageMeta;
    };
}

export interface ServiceSubgroup {
    id: string;
    name: string;
    servicesCount: number;
}

export interface ServiceGroup {
    id: number;
    ids: number[];
    name: string;
    servicesCount: number;
    hasSubgroups: boolean;
    subgroups?: ServiceSubgroup[];
}

export interface GroupsStructureResponse {
    status: string;
    data: {
        groups: ServiceGroup[];
        lastUpdated: string | null;
    };
}

export interface TimeSlot {
    date?: string;
    start: string;
    end: string;
    specialist: number;
}

export interface ScheduleData {
    list: {
        [date: string]: TimeSlot[];
    };
}

export interface ScheduleResponse {
    status: string;
    data: ScheduleData;
}

interface AppointmentEvent {
    date: string;
    time_start: string;
    time_end?: string;
}

export interface CreateAppointmentResponse {
    status: string;
    data: {
        status: string;
        message: string;
        event: AppointmentEvent;
    };
}

export interface ErrorResponse {
    status: 'error';
    error: {
        type: string;
        message: string;
    };
}

export interface GetDoctorsParams {
    event_type?: number;
    search?: string;
    limit?: number;
    page?: number;
}

export interface GetServicesParams {
    search?: string;
    sort?: string;
    id?: string;
    group?: number;
    specialist?: number;
    limit?: number;
    page?: number;
}

export interface GetCachedServicesParams {
    search?: string;
    exclude?: string;
    sort?: string;
    id?: string;
    group?: number;
    subgroup?: string;
    limit?: number;
    page?: number;
}

export interface GetScheduleParams {
    event_type?: number;
    specialist?: number;
    date_start?: string;
    date_end?: string;
}

export interface EventRequest {
    event_type: number;
    specialist: number;
    date: string;
    time_start: string;
}

export interface NewPatientClientRequest {
    phone?: string;
    lastname: string;
    firstname: string;
    middlename?: string;
    birthday?: string;
}

export interface ExistingPatientClientRequest {
    phone: string;
}

export type ClientRequest = NewPatientClientRequest | ExistingPatientClientRequest;

export interface CreateAppointmentRequest {
    event: EventRequest;
    client: ClientRequest;
    comment: string;
    existingPatient?: boolean;
}

export interface PatientLookupResponse {
    status: string;
    data: {
        found: boolean;
    };
}
