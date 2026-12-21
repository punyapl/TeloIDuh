import { useMemo } from 'react';
import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';

const markdown = new MarkdownIt({
    html: true,
    breaks: true,
    linkify: true,
    typographer: true,
});

interface MarkdownRendererProps {
    content: string;
    className?: string;
}

export const MarkdownRenderer = ({ content, className = '' }: MarkdownRendererProps) => {
    const html = useMemo(() => DOMPurify.sanitize(markdown.render(content)), [content]);

    return (
        <div
            className={`font-p-md text-text-primary [&_p]:mb-[12px] [&_p:last-child]:mb-0 [&_ul]:mb-[12px] [&_ul]:list-disc [&_ul]:pl-[24px] [&_ol]:mb-[12px] [&_ol]:list-decimal [&_ol]:pl-[24px] [&_li]:mb-[4px] [&_h1]:font-h2 [&_h2]:font-h3 [&_h3]:font-h4 [&_h4]:font-h5 [&_h5]:font-h6 [&_a]:text-accent [&_a]:underline [&_strong]:font-bold [&_em]:italic [&_blockquote]:border-l-[3px] [&_blockquote]:border-accent [&_blockquote]:pl-[16px] [&_blockquote]:text-text-secondary [&_pre]:overflow-x-auto [&_pre]:rounded-[5px] [&_pre]:bg-background-secondary [&_pre]:p-[16px] [&_code]:font-mono [&_table]:w-full [&_th]:p-[8px] [&_th]:text-left [&_th]:align-top [&_td]:p-[8px] [&_td]:align-top ${className}`}
            dangerouslySetInnerHTML={{ __html: html }}
        />
    );
};
