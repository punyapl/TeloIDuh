export type Appointment = {
    serviceId: string;
    serviceName: string;
    doctorId: string;
    doctorName: string;
    date: string;
    timeStart: string;
    comment: string;
}

export type Patient = {
    phone: string;
    lastname: string;
    firstname: string;
    middlename?: string;
    birthday?: string;
    existingPatient?: boolean;
}

export type Form = {
    event: Appointment;
    client: Patient;
    comment: string;
}

export type Step = 'contactInfo' | 'appointmentInfo' | 'result'
