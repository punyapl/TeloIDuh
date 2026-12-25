import { useId, useState } from 'react'
import { lookupPatient } from '@/shared/api'
import type { Patient } from '../../types'
import { Button } from '@/shared/ui/Button'
import { Checkbox } from '@/shared/ui/Checkbox'
import { PhoneInput } from '@/shared/ui/PhoneInput'
import { TextInput } from '@/shared/ui/TextInput'

interface ContactInfoFormProps {
    onSubmit: (data: Patient) => void
    initialData: Patient | null
}

type PatientStatus = 'unknown' | 'existing' | 'new' | 'not-found'

const EMPTY_PATIENT: Patient = {
    phone: '',
    lastname: '',
    firstname: '',
}

const PATIENT_NOT_FOUND_MESSAGE =
    'Данные не найдены. Пожалуйста, введите свои данные'
const LOOKUP_FAILED_MESSAGE =
    'Не удалось проверить данные. Пожалуйста, попробуйте ещё раз'

export const ContactInfoForm = (props: ContactInfoFormProps) => {
    const { onSubmit, initialData } = props
    const formId = useId()

    const [patientStatus, setPatientStatus] = useState<PatientStatus>('unknown')
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [formData, setFormData] = useState<Patient>(initialData ?? EMPTY_PATIENT)
    const [isCheckboxChecked, setIsCheckboxChecked] = useState(false)

    const handleInputChange = (field: 'lastname' | 'firstname') => (
        event: React.ChangeEvent<HTMLInputElement>,
    ) => {
        setFormData((prev) => ({
            ...prev,
            [field]: event.target.value,
        }))
    }

    const handlePhoneChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        setFormData((prev) => ({
            ...prev,
            phone: event.target.value,
        }))
    }

    const handlePatientStatusChange = (status: 'existing' | 'new') => {
        setPatientStatus(status)
        setError(null)
    }

    const phoneDigits = formData.phone.replace(/\D/g, '')
    const isPhoneComplete = phoneDigits.length === 11 && phoneDigits.startsWith('7')
    const canSubmitNew =
        formData.lastname.trim().length > 0 &&
        formData.firstname.trim().length > 0 &&
        isPhoneComplete &&
        isCheckboxChecked
    const canSubmitExisting = isPhoneComplete && isCheckboxChecked && !loading

    const handleExistingPatientSubmit = async () => {
        if (!canSubmitExisting) return
        setLoading(true)
        setError(null)

        const phone = formData.phone.trim()
        try {
            const { found } = await lookupPatient(phone)
            if (found) {
                onSubmit({
                    phone,
                    lastname: '',
                    firstname: '',
                    existingPatient: true,
                })
                return
            }
            setPatientStatus('not-found')
            setError(PATIENT_NOT_FOUND_MESSAGE)
        } catch {
            setError(LOOKUP_FAILED_MESSAGE)
        } finally {
            setLoading(false)
        }
    }

    const handleNewPatientSubmit = () => {
        if (!canSubmitNew) return
        onSubmit({
            phone: formData.phone.trim(),
            lastname: formData.lastname.trim(),
            firstname: formData.firstname.trim(),
        })
    }

    return (
        <div className="flex flex-col gap-5" role="form" aria-label="Контактная информация клиента">
            <div
                className="flex flex-col items-center gap-5"
                role="group"
                aria-labelledby={`${formId}-question`}
            >
                <p id={`${formId}-question`} className="font-p-lg text-text-primary">
                    Вы уже были в нашей клинике?
                </p>
                <div
                    className="flex gap-5"
                    role="radiogroup"
                    aria-labelledby={`${formId}-question`}
                >
                    <Button
                        type="button"
                        theme={patientStatus === 'existing' ? 'default' : 'light'}
                        onClick={() => handlePatientStatusChange('existing')}
                        text="Да"
                        role="radio"
                        aria-checked={patientStatus === 'existing'}
                        aria-label="Да, я уже был(а) в клинике"
                    />
                    <Button
                        type="button"
                        theme={patientStatus === 'new' ? 'default' : 'light'}
                        onClick={() => handlePatientStatusChange('new')}
                        text="Нет"
                        role="radio"
                        aria-checked={patientStatus === 'new'}
                        aria-label="Нет, я новый пациент"
                    />
                </div>
            </div>
            {patientStatus === 'existing' && (
                <div
                    className="flex flex-col gap-5"
                    role="region"
                    aria-label="Информация для существующих пациентов"
                >
                    <PhoneInput
                        id={`${formId}-existing-phone`}
                        label="Телефон"
                        required
                        autoComplete="tel"
                        value={formData.phone}
                        onChange={handlePhoneChange}
                        placeholder="+7 (___) ___-__-__"
                        aria-required="true"
                    />
                    {error && (
                        <div
                            className="text-red-500 font-p-md text-center"
                            role="alert"
                            aria-live="assertive"
                        >
                            {error}
                        </div>
                    )}
                    <Checkbox
                        label="Согласие с политикой конфиденциальности*"
                        required
                        aria-required="true"
                        checked={isCheckboxChecked}
                        onChange={(event) => setIsCheckboxChecked(event.target.checked)}
                    />
                    <Button
                        type="button"
                        theme="default"
                        onClick={handleExistingPatientSubmit}
                        disabled={!canSubmitExisting}
                        text={loading ? 'Поиск...' : 'Далее'}
                        aria-label={
                            loading
                                ? 'Поиск данных пациента'
                                : 'Перейти к выбору времени приёма'
                        }
                    />
                </div>
            )}
            {(patientStatus === 'not-found' || patientStatus === 'new') && (
                <div
                    className="flex flex-col gap-5"
                    role="region"
                    aria-label="Информация для новых пациентов"
                >
                    {patientStatus === 'not-found' && (
                        <div
                            className="text-red-500 font-p-md text-center"
                            role="alert"
                            aria-live="assertive"
                        >
                            {error}
                        </div>
                    )}
                    <TextInput
                        id={`${formId}-lastname`}
                        label="Фамилия"
                        required
                        autoComplete="family-name"
                        maxLength={100}
                        value={formData.lastname}
                        onChange={handleInputChange('lastname')}
                        aria-required="true"
                    />
                    <TextInput
                        id={`${formId}-firstname`}
                        label="Имя"
                        required
                        autoComplete="given-name"
                        maxLength={100}
                        value={formData.firstname}
                        onChange={handleInputChange('firstname')}
                        aria-required="true"
                    />
                    <PhoneInput
                        id={`${formId}-new-phone`}
                        label="Телефон"
                        required
                        autoComplete="tel"
                        value={formData.phone}
                        onChange={handlePhoneChange}
                        placeholder="+7 (___) ___-__-__"
                        aria-required="true"
                    />
                    <Checkbox
                        label="Согласие с политикой конфиденциальности*"
                        required
                        aria-required="true"
                        checked={isCheckboxChecked}
                        onChange={(event) => setIsCheckboxChecked(event.target.checked)}
                    />
                    <Button
                        type="button"
                        theme="default"
                        onClick={handleNewPatientSubmit}
                        disabled={!canSubmitNew}
                        text="Далее"
                        aria-label="Перейти к выбору времени приёма"
                    />
                </div>
            )}
        </div>
    )
}
