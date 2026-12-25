import { useEffect, useState } from 'react'
import type { Patient, Appointment } from '../../types'
import {
    getDoctors,
    getSchedule,
    getServices,
    type Doctor,
    type Service,
    type TimeSlot,
} from '@/shared/api'
import { useDevice } from '@/shared/hooks/useDevice'
import { Button } from '@/shared/ui/Button'
import { Dropdown } from '@/shared/ui/Dropdown'
import { TextareaInput } from '@/shared/ui/TextareaInput'
import { TimeSlotPicker } from '@/shared/ui/TimeSlotPicker'

interface AppointmentInfoFormProps {
    onSubmit: (appointmentData: Appointment, patientData: Patient | null) => Promise<void>
    patientData: Patient | null
    appointmentData: Appointment
    onAppointmentDataChange: (data: Appointment) => void
    isServiceProvided?: boolean
    isSpecialistProvided?: boolean
}

const HIDDEN_SERVICE_GROUP = 'лаборатория цлд'

const filterBookableServices = (services: Service[]) =>
    services.filter(
        (service) =>
            service.group?.name.trim().toLowerCase() !== HIDDEN_SERVICE_GROUP,
    )

const scheduleToTimeSlots = (schedule: Record<string, TimeSlot[]>) =>
    Object.entries(schedule ?? {}).flatMap(([date, slots]) =>
        Array.isArray(slots)
            ? slots.map((slot) => ({
                date,
                start: slot.start,
                end: slot.end,
                specialist: slot.specialist,
            }))
            : [],
    )

export const AppointmentInfoForm = (props: AppointmentInfoFormProps) => {
    const {
        onSubmit,
        patientData,
        appointmentData,
        onAppointmentDataChange,
        isServiceProvided = false,
        isSpecialistProvided = false,
    } = props

    const { isMobile } = useDevice()
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [services, setServices] = useState<Service[]>([])
    const [doctors, setDoctors] = useState<Doctor[]>([])
    const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([])

    const providedDoctorId = isSpecialistProvided ? appointmentData.doctorId : ''

    useEffect(() => {
        if (isServiceProvided) return

        let cancelled = false
        const loadServices = async () => {
            try {
                const response = await getServices({
                    limit: 500,
                    ...(providedDoctorId ? { specialist: Number(providedDoctorId) } : {}),
                })
                if (cancelled) return
                setServices(filterBookableServices(response.data.list))
            } catch {
                if (!cancelled) setError('Ошибка при загрузке услуг')
            }
        }

        void loadServices()
        return () => {
            cancelled = true
        }
    }, [isServiceProvided, providedDoctorId])

    useEffect(() => {
        if (isSpecialistProvided || !appointmentData.serviceId) return

        let cancelled = false
        const loadDoctors = async () => {
            try {
                const response = await getDoctors({
                    event_type: Number(appointmentData.serviceId),
                })
                if (cancelled) return
                setDoctors(response.data.list)
            } catch {
                if (!cancelled) setError('Ошибка при загрузке врачей')
            }
        }

        void loadDoctors()
        return () => {
            cancelled = true
        }
    }, [appointmentData.serviceId, isSpecialistProvided])

    useEffect(() => {
        if (!appointmentData.serviceId || !appointmentData.doctorId) return

        let cancelled = false
        const loadTimeSlots = async () => {
            try {
                const response = await getSchedule({
                    event_type: Number(appointmentData.serviceId),
                    specialist: Number(appointmentData.doctorId),
                })
                if (cancelled) return
                setTimeSlots(scheduleToTimeSlots(response.data.list))
            } catch {
                if (!cancelled) {
                    setTimeSlots([])
                    setError('Ошибка при загрузке доступного времени')
                }
            }
        }

        void loadTimeSlots()
        return () => {
            cancelled = true
        }
    }, [appointmentData.serviceId, appointmentData.doctorId])

    const handleServiceChange = (serviceId: string) => {
        setError(null)
        setTimeSlots([])
        if (!isSpecialistProvided) setDoctors([])
        const selectedService = services.find(
            (service) => service.id.toString() === serviceId,
        )
        onAppointmentDataChange({
            ...appointmentData,
            serviceId,
            serviceName: selectedService?.name ?? '',
            doctorId: isSpecialistProvided ? appointmentData.doctorId : '',
            doctorName: isSpecialistProvided ? appointmentData.doctorName : '',
            date: '',
            timeStart: '',
        })
    }

    const handleDoctorChange = (doctorId: string) => {
        setError(null)
        setTimeSlots([])
        const selectedDoctor = doctors.find(
            (doctor) => doctor.id.toString() === doctorId,
        )
        onAppointmentDataChange({
            ...appointmentData,
            doctorId,
            doctorName: selectedDoctor?.fullName ?? '',
            date: '',
            timeStart: '',
        })
    }

    const handleCommentChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
        onAppointmentDataChange({
            ...appointmentData,
            comment: event.target.value,
        })
    }

    const handleTimeSlotSelect = (date: string, timeStart: string) => {
        onAppointmentDataChange({
            ...appointmentData,
            date,
            timeStart,
        })
    }

    const handleSubmit = async () => {
        setLoading(true)
        setError(null)
        try {
            await onSubmit(appointmentData, patientData)
        } finally {
            setLoading(false)
        }
    }

    const canSubmit =
        Boolean(appointmentData.serviceId) &&
        Boolean(appointmentData.doctorId) &&
        Boolean(appointmentData.date) &&
        Boolean(appointmentData.timeStart)

    return (
        <div className="flex flex-col gap-5" role="form" aria-label="Информация о записи">
            {!isServiceProvided && (
                <Dropdown
                    options={services.map((service) => ({
                        value: service.id.toString(),
                        label: service.name,
                    }))}
                    value={appointmentData.serviceId}
                    onChange={handleServiceChange}
                    label="Услуга"
                    placeholder="Выберите услугу"
                    required
                    searchable
                />
            )}
            {!isSpecialistProvided && (
                <Dropdown
                    options={doctors.map((doctor) => ({
                        value: doctor.id.toString(),
                        label: doctor.fullName,
                    }))}
                    value={appointmentData.doctorId}
                    onChange={handleDoctorChange}
                    label="Врач"
                    placeholder="Выберите врача"
                    required
                    disabled={!appointmentData.serviceId}
                    searchable
                />
            )}
            <TimeSlotPicker
                availableSlots={timeSlots}
                onSlotSelect={handleTimeSlotSelect}
                selectedDate={appointmentData.date}
                selectedTime={appointmentData.timeStart}
                disabled={!appointmentData.doctorId}
            />
            <TextareaInput
                label="Комментарий"
                placeholder="Опишите ваш вопрос или пожелания..."
                value={appointmentData.comment}
                maxLength={1000}
                onChange={handleCommentChange}
            />
            {error && (
                <div className="text-red-500 font-p-md text-center" role="alert" aria-live="assertive">
                    {error}
                </div>
            )}
            <Button
                theme="default"
                size={isMobile ? 'small' : 'regular'}
                onClick={handleSubmit}
                disabled={loading || !canSubmit}
                text={loading ? 'Создание записи...' : 'Записаться'}
                aria-label={loading ? 'Создание записи на приём' : 'Подтвердить запись на приём'}
            />
        </div>
    )
}
