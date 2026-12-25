import type { ChangeEventHandler, TextareaHTMLAttributes } from 'react'

type TextareaInputProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> & {
    label?: string;
    required?: boolean;
    onChange?: ChangeEventHandler<HTMLTextAreaElement>;
    error?: string;
}

export const TextareaInput = (props: TextareaInputProps) => {
    const {
        label,
        required,
        placeholder,
        disabled,
        value,
        defaultValue,
        onChange,
        error,
        className = '',
        id,
        rows = 4,
        ...textareaProps
    } = props

    return (
        <div className={`flex flex-col gap-[6px] ${className}`}>
            {label && (
                <label htmlFor={id} className="font-lbl text-accent uppercase">
                    {label}{required && ' *'}
                </label>
            )}
            <textarea
                {...textareaProps}
                id={id}
                className={`resize-y py-[10px] min-h-[104px] grow min-w-0 px-[10px] font-p-sm border-b text-text-primary
                    ${error ? 'border-red-500' : 'border-design-elements'}
                    bg-transparent focus:border-accent focus:outline-none transition-colors duration-200 ease-in-out
                    placeholder:text-text-secondary`}
                placeholder={placeholder}
                disabled={disabled}
                required={required}
                rows={rows}
                value={value}
                defaultValue={defaultValue}
                onChange={onChange}
            />
            {error && <span className="text-red-500">{error}</span>}
        </div>
    )
}
