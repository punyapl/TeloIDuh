import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/shared/ui/Button';
import { getRouteSpecialist } from '@/shared/const/router';
import type { Specialist } from '@/entities/Specialist';
import { SignUpModal } from '@/widgets/SignUpModal';

interface SpecialistCardProps {
    image: string;
    specialty: string;
    index: string; // номер (01, 02, ...)
    name: string;
    id: string | number;
    specialistData: Specialist;
    incomplete?: boolean;
    onAppointment?: () => void;
}

export const SpecialistCard = (props: SpecialistCardProps) => {
    const {
        image,
        specialty,
        index,
        name,
        id,
        specialistData,
        incomplete = false,
        onAppointment,
    } = props;
    const [isSignUpOpen, setIsSignUpOpen] = useState(false);

    const handleAppointment = () => {
        onAppointment?.();
        setIsSignUpOpen(true);
    };

    return (
        <div className="flex flex-col gap-[24px] bg-transparent w-full xl:max-w-[428px] h-full group">
            <Link
                to={getRouteSpecialist(id)}
                className="flex flex-col gap-[24px] rounded-[4px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
                {/* Фото */}
                <div className="relative w-full h-[520px] max-md:h-[420px] overflow-hidden bg-background-secondary rounded-[4px] shrink-0">
                    <img
                        src={image}
                        alt={name}
                        className="w-full h-full object-cover object-top transition-transform duration-1000 group-hover:scale-110"
                    />
                    {incomplete && (
                        <span className="absolute left-[16px] top-[16px] px-[12px] py-[8px] rounded-[5px] bg-background font-lbl text-accent uppercase">
                            Данные заполняются
                        </span>
                    )}
                </div>

                <div className="flex flex-col gap-[16px]">
                    {/* Мета: специальность + номер */}
                    <div className="flex items-center justify-between">
                        <span className="font-lbl-number text-accent uppercase">
                            {specialty}
                        </span>
                        <span className="font-lbl-number text-design-elements">
                            {index}
                        </span>
                    </div>

                    {/* Имя */}
                    <h4 className="font-h4 text-heading uppercase">
                        {name}
                    </h4>
                </div>
            </Link>

            <div className='flex flex-col justify-between gap-[24px] h-full'>
                {/* Кнопка */}
                <Button
                    theme='default'
                    onClick={handleAppointment}
                    className="w-full"
                    text='Записаться'
                />
            </div>
            <SignUpModal
                isOpen={isSignUpOpen}
                onClose={() => setIsSignUpOpen(false)}
                specialistData={specialistData}
            />
        </div>
    );
};
