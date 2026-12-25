// pages/PreviewRedirect/PreviewRedirect.tsx
import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { verifyPreviewSession } from '@/shared/api';
import { clearPreviewSession, setPreviewSession } from '@/shared/lib/preview';

export const PreviewRedirect = () => {
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();

    useEffect(() => {
        const controller = new AbortController();
        let cancelled = false;

        const openPreview = async () => {
            const secret = searchParams.get('secret') ?? '';
            const requestedPath = searchParams.get('path');
            const status = searchParams.get('status');
            const path =
                requestedPath?.startsWith('/') && !requestedPath.startsWith('//')
                    ? requestedPath
                    : '/';

            const allowed = await verifyPreviewSession(secret, controller.signal);
            if (cancelled) return;

            if (!allowed) {
                clearPreviewSession();
                navigate('/', { replace: true });
                return;
            }

            setPreviewSession(secret, status);
            navigate(path, { replace: true });
        };

        void openPreview();
        return () => {
            cancelled = true;
            controller.abort();
        };
    }, [searchParams, navigate]);

    return null;
};
