import { useState, type Dispatch, type SetStateAction } from 'react'
import { createAppointment, type Doctor, type Service } from '@/shared/api'
import type { CreateAppointmentRequest } from '@/shared/api'
import { AppointmentInfoForm } from '../AppointmentInfoForm/AppointmentInfoForm'
import { ContactInfoForm } from '../ContactInfoForm/ContactInfoForm'
import { ResultStep } from '../ResultStep/ResultStep'
import type { Appointment, Patient, Step } from '../../types'

type SignUpFormProps = {
    appointmentData?: Service;
    specialistData?: Doctor;
    step: Step;
    setStep: Dispatch<SetStateAction<Step>>;
}

export const SignUpForm = (props: SignUpFormProps) => {
    const {
        appointmentData: providedAppointmentData,
        specialistData: providedSpecialistData,
        step,
        setStep,
    } = props

    const [patientData, setPatientData] = useState<Patient | null>(null)
    const [appointmentData, setAppointmentData] = useState<Appointment>(() => ({
        serviceId: providedAppointmentData ? String(providedAppointmentData.id) : '',
        serviceName: providedAppointmentData?.name ?? '',
        doctorId: providedSpecialistData ? String(providedSpecialistData.id) : '',
        doctorName: providedSpecialistData?.fullName ?? '',
        date: '',
        timeStart: '',
        comment: '',
    }))
    const [resultType, setResultType] = useState<'success' | 'error'>('error')

    const handleContactInfoSubmit = (data: Patient) => {
        setPatientData(data)
        setStep('appointmentInfo')
    }

    const handleAppointmentSubmit = async (
        selectedAppointment: Appointment,
        patient: Patient | null,
    ) => {
        if (!patient) {
            setResultType('error')
            setStep('result')
            return
        }

        const event = {
            event_type: Number(selectedAppointment.serviceId),
            specialist: Number(selectedAppointment.doctorId),
            date: selectedAppointment.date,
            time_start: selectedAppointment.timeStart,
        }

        const requestData: CreateAppointmentRequest = patient.existingPatient
            ? {
                event,
                client: { phone: patient.phone },
                comment: selectedAppointment.comment,
                existingPatient: true,
            }
            : {
                event,
                client: {
                    phone: patient.phone,
                    lastname: patient.lastname,
                    firstname: patient.firstname,
                    ...(patient.middlename ? { middlename: patient.middlename } : {}),
                    ...(patient.birthday ? { birthday: patient.birthday } : {}),
                },
                comment: selectedAppointment.comment,
            }

        try {
            const createdAppointment = await createAppointment(requestData)
            setAppointmentData((prev) => ({
                ...prev,
                date: createdAppointment.event?.date ?? prev.date,
                timeStart: createdAppointment.event?.time_start ?? prev.timeStart,
            }))
            setResultType('success')
        } catch {
            setResultType('error')
        } finally {
            setStep('result')
        }
    }

    const renderStep = () => {
        switch (step) {
            case 'contactInfo':
                return (
                    <ContactInfoForm
                        onSubmit={handleContactInfoSubmit}
                        initialData={patientData}
                    />
                )
            case 'appointmentInfo':
                return (
                    <AppointmentInfoForm
                        onSubmit={handleAppointmentSubmit}
                        patientData={patientData}
                        appointmentData={appointmentData}
                        onAppointmentDataChange={setAppointmentData}
                        isServiceProvided={Boolean(providedAppointmentData)}
                        isSpecialistProvided={Boolean(providedSpecialistData)}
                    />
                )
            case 'result':
                return (
                    <ResultStep result={resultType} appointmentData={appointmentData} />
                )
            default:
                return null
        }
    }

    return (
        <div className="signup-form-container" role="form" aria-label="Форма записи на приём">
            {renderStep()}
        </div>
    )
}
