const PREVIEW_STATUS_KEY = 'previewStatus';
const PREVIEW_SECRET_KEY = 'previewToken';

export const getPreviewSecret = (): string =>
    sessionStorage.getItem(PREVIEW_SECRET_KEY) ?? '';

export const setPreviewSession = (secret: string, status: string | null): void => {
    if (status === 'draft') {
        sessionStorage.setItem(PREVIEW_STATUS_KEY, 'draft');
        sessionStorage.setItem(PREVIEW_SECRET_KEY, secret);
        return;
    }

    sessionStorage.setItem(PREVIEW_STATUS_KEY, status ?? 'published');
    sessionStorage.removeItem(PREVIEW_SECRET_KEY);
};

export const clearPreviewSession = (): void => {
    sessionStorage.removeItem(PREVIEW_STATUS_KEY);
    sessionStorage.removeItem(PREVIEW_SECRET_KEY);
};

export const isPreviewMode = (): boolean =>
    sessionStorage.getItem(PREVIEW_STATUS_KEY) === 'draft' && getPreviewSecret() !== '';
