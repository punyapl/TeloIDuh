import { useMemo, useState } from 'react'
import dayjs from 'dayjs'
import ChevronDown from '@/shared/assets/icons/ChevronDown.svg'
import type { TimeSlot } from '@/shared/api'
import { useDevice } from '@/shared/hooks/useDevice'
import { formatDate } from '@/shared/lib/dateFormatter'
import { Icon } from '@/shared/ui/Icon'

type TimeSlotPickerProps = {
    availableSlots: TimeSlot[];
    onSlotSelect?: (date: string, timeStart: string, timeEnd: string) => void;
    selectedDate?: string;
    selectedTime?: string;
    disabled?: boolean;
}

type PreparedTimeSlot = TimeSlot & { date: string }

const getTimePart = (value: string) => {
    const separatorIndex = value.indexOf('T')
    return separatorIndex >= 0 ? value.slice(separatorIndex + 1) : value
}

export const TimeSlotPicker = (props: TimeSlotPickerProps) => {
    const {
        availableSlots,
        onSlotSelect,
        selectedDate: externalSelectedDate,
        selectedTime: externalSelectedTime,
        disabled = false,
    } = props
    const { isMobile } = useDevice()

    const [internalSelectedDate, setInternalSelectedDate] = useState(
        () => dayjs().format('YYYY-MM-DD'),
    )
    const [internalSelectedTime, setInternalSelectedTime] = useState('')

    const preparedSlots = useMemo<PreparedTimeSlot[]>(
        () =>
            availableSlots.flatMap((slot) => {
                if (!slot.date) return []
                const start = getTimePart(slot.start)
                const end = getTimePart(slot.end)
                if (!start) return []
                return [{ ...slot, date: slot.date, start, end }]
            }),
        [availableSlots],
    )

    const allDates = useMemo(
        () => Array.from(new Set(preparedSlots.map((slot) => slot.date))).sort(),
        [preparedSlots],
    )

    const fallbackDate = allDates.includes(internalSelectedDate)
        ? internalSelectedDate
        : (allDates[0] ?? internalSelectedDate)
    const selectedDate =
        externalSelectedDate && allDates.includes(externalSelectedDate)
            ? externalSelectedDate
            : fallbackDate
    const selectedTime = externalSelectedTime || internalSelectedTime
    const currentDateIndex = allDates.indexOf(selectedDate)
    const slotsForSelectedDate = preparedSlots.filter(
        (slot) => slot.date === selectedDate,
    )

    const handleDateChange = (date: string) => {
        setInternalSelectedDate(date)
        setInternalSelectedTime('')
        onSlotSelect?.(date, '', '')
    }

    const handleTimeSelect = (slot: PreparedTimeSlot) => {
        setInternalSelectedDate(slot.date)
        setInternalSelectedTime(slot.start)
        onSlotSelect?.(slot.date, slot.start, slot.end)
    }

    if (allDates.length === 0) {
        return (
            <div className="flex flex-col gap-5">
                <p className="font-p-lg text-text-secondary text-center">
                    Нет доступного времени для записи
                </p>
            </div>
        )
    }

    const canGoPrevious = currentDateIndex > 0 && !disabled
    const canGoNext = currentDateIndex < allDates.length - 1 && !disabled
    const iconSize = isMobile ? 16 : 20

    return (
        <div className="flex flex-col gap-5">
            <div className="flex px-6 py-3 justify-between items-center border border-design-elements rounded-[10px]">
                <button
                    type="button"
                    aria-label="Предыдущий день"
                    disabled={!canGoPrevious}
                    onClick={() => handleDateChange(allDates[currentDateIndex - 1])}
                    className={`flex items-center justify-center ${canGoPrevious ? 'cursor-pointer' : 'opacity-30 cursor-not-allowed'}`}
                >
                    <Icon
                        Svg={ChevronDown}
                        width={iconSize}
                        height={iconSize}
                        className="stroke-text-primary rotate-90"
                    />
                </button>
                <p className="font-p-lg text-text-primary" aria-live="polite">
                    {formatDate(selectedDate, 'D MMMM')}
                </p>
                <button
                    type="button"
                    aria-label="Следующий день"
                    disabled={!canGoNext}
                    onClick={() => handleDateChange(allDates[currentDateIndex + 1])}
                    className={`flex items-center justify-center ${canGoNext ? 'cursor-pointer' : 'opacity-30 cursor-not-allowed'}`}
                >
                    <Icon
                        Svg={ChevronDown}
                        width={iconSize}
                        height={iconSize}
                        className="stroke-text-primary -rotate-90"
                    />
                </button>
            </div>
            <div className="flex flex-wrap gap-3 sm:gap-5">
                {slotsForSelectedDate.length > 0 ? (
                    slotsForSelectedDate.map((slot) => {
                        const isSelected =
                            selectedTime === slot.start && selectedDate === slot.date
                        return (
                            <button
                                key={`${slot.date}-${slot.start}-${slot.specialist}`}
                                type="button"
                                disabled={disabled}
                                aria-pressed={isSelected}
                                className={`
                                    flex items-center justify-center border font-p-sm leading-none
                                    ${isSelected
                                        ? 'bg-accent text-background border-accent'
                                        : 'bg-white text-text-primary border-design-elements hover:border-accent'
                                    }
                                    ${isMobile ? 'py-2.5 px-5 rounded-[10px]' : 'py-3 px-4 rounded-xl'}
                                    ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
                                `}
                                onClick={() => handleTimeSelect(slot)}
                            >
                                {slot.start}
                            </button>
                        )
                    })
                ) : (
                    <p className="font-p-lg text-text-secondary text-center w-full">
                        Нет доступного времени на выбранную дату
                    </p>
                )}
            </div>
        </div>
    )
}
