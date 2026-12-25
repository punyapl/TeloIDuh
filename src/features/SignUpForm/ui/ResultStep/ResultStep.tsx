import Heart from '@/shared/assets/icons/Heart.svg'
import XMark from '@/shared/assets/icons/XMark.svg'
import { formatDate } from '@/shared/lib/dateFormatter'
import { Icon } from '@/shared/ui/Icon'
import type { Appointment } from '../../types'

type ResultStepProps = {
    result: 'success' | 'error'
    appointmentData: Appointment
}

const formatAppointmentDateTime = (appointmentData: Appointment) =>
    [
        appointmentData.date
            ? formatDate(appointmentData.date, 'D MMMM YYYY')
            : '',
        appointmentData.timeStart,
    ]
        .filter(Boolean)
        .join(', ')

export const ResultStep = (props: ResultStepProps) => {
    const { result, appointmentData } = props
    const appointmentDateTime = formatAppointmentDateTime(appointmentData)

    return (
        <div className="flex flex-col gap-5" aria-label="Результат записи">
            {result === 'success' ? (
                <div className="flex flex-col gap-3 items-center" role="status">
                    <Icon
                        Svg={Heart}
                        width={74}
                        height={74}
                        className="fill-accent stroke-accent stroke-[3px]"
                    />
                    <h5 className="font-h5 text-center text-accent">Вы были успешно записаны!</h5>
                    <dl
                        className="flex flex-col gap-4 w-full p-5 rounded-[5px] bg-background-secondary"
                        aria-label="Информация о записи"
                    >
                        <div className="flex flex-col gap-1">
                            <dt className="font-lbl-card text-text-secondary uppercase">
                                Услуга
                            </dt>
                            <dd className="font-p-md text-text-primary break-words">
                                {appointmentData.serviceName || 'Не указана'}
                            </dd>
                        </div>
                        <div className="flex flex-col gap-1">
                            <dt className="font-lbl-card text-text-secondary uppercase">
                                Врач
                            </dt>
                            <dd className="font-p-md text-text-primary break-words">
                                {appointmentData.doctorName || 'Не указан'}
                            </dd>
                        </div>
                        <div className="flex flex-col gap-1">
                            <dt className="font-lbl-card text-text-secondary uppercase">
                                Дата и время
                            </dt>
                            <dd className="font-p-md text-text-primary">
                                {appointmentDateTime || 'Не указаны'}
                            </dd>
                        </div>
                    </dl>
                </div>
            ) : (
                <div className="flex flex-col gap-3 items-center" role="alert">
                    <Icon
                        Svg={XMark}
                        width={74}
                        height={74}
                        className="stroke-accent stroke-[3px]"
                    />
                    <h5 className="font-h5 text-center text-accent">Не удалось создать запись</h5>
                    <p className="font-p-md text-text-primary text-center">
                        Пожалуйста, попробуйте позже
                    </p>
                </div>
            )}
        </div>
    )
}
