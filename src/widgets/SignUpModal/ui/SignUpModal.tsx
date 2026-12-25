import { useState } from 'react'
import type { Doctor, Service } from '@/shared/api'
import type { Step } from '@/features/SignUpForm/types/form'
import { SignUpForm } from '@/features/SignUpForm/ui'
import { useDevice } from '@/shared/hooks/useDevice'
import { Modal, type ModalProps } from '@/shared/ui/Modal'

type SignUpModalProps = Omit<ModalProps, 'children'> & {
    appointmentData?: Service;
    specialistData?: Doctor;
};

export const SignUpModal = (props: SignUpModalProps) => {
    const { appointmentData, specialistData } = props
    const { isMobile } = useDevice()
    const [step, setStep] = useState<Step>('contactInfo')

    const handleBackButtonClick = () => {
        if (step === 'appointmentInfo') {
            setStep('contactInfo')
        }
    }

    const getModalTitle = () => {
        switch (step) {
            case 'contactInfo':
                return 'Контактная информация'
            case 'appointmentInfo':
                return 'Информация о записи'
            case 'result':
                return ''
            default:
                return ''
        }
    }

    const handleCloseModal = () => {
        setStep('contactInfo')
        props.onClose()
    }

    const formKey = [
        props.isOpen ? 'open' : 'closed',
        appointmentData?.id ?? '',
        specialistData?.id ?? '',
    ].join('-')

    return (
        <Modal
            isOpen={props.isOpen}
            onClose={handleCloseModal}
            onBackButtonClick={step === 'appointmentInfo' ? handleBackButtonClick : undefined}
            title={getModalTitle()}
            size={isMobile ? 'sm' : 'lg'}
        >
            <SignUpForm
                key={formKey}
                step={step}
                setStep={setStep}
                appointmentData={appointmentData}
                specialistData={specialistData}
            />
        </Modal>
    )
}
