import MaskedInput from 'react-text-mask';
import { forwardRef, useId, type ChangeEvent, type InputHTMLAttributes } from 'react';

interface PhoneInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
    label?: string;
    value: string;
    onChange: (event: ChangeEvent<HTMLInputElement>) => void;
    error?: string;
}

export const PhoneInput = forwardRef<HTMLElement, PhoneInputProps>(
    ({ label, value, onChange, onBlur, error, placeholder, className, id, required, ...inputProps }, ref) => {
        const generatedId = useId();
        const inputId = id ?? generatedId;
        const phoneMask = [
            '+', '7', ' ', '(', /[1-9]/, /\d/, /\d/, ')', ' ', /\d/, /\d/, /\d/, '-', /\d/, /\d/, '-', /\d/, /\d/
        ];

        return (
            <div className={`flex flex-col gap-[6px] ${className || ''}`}>
                {label && (
                    <label htmlFor={inputId} className="font-lbl text-accent uppercase">
                        {label}{required && ' *'}
                    </label>
                )}
                <MaskedInput
                    ref={ref as never}
                    id={inputId}
                    mask={phoneMask}
                    value={value}
                    onChange={onChange}
                    onBlur={onBlur}
                    required={required}
                    placeholder={placeholder}
                    guide={false}
                    {...inputProps}
                    className={`min-h-8 grow min-w-0 shrink p-[10px] font-p-sm border-b text-text-primary
                        ${error ? 'border-red-500' : 'border-design-elements'} 
                        focus:border-accent focus:outline-none transition-colors duration-200 ease-in-out
                        placeholder:text-text-secondary
                    `}
                />
                {error && <span className="font-cap text-red-500">{error}</span>}
            </div>
        );
    }
);

PhoneInput.displayName = 'PhoneInput';
