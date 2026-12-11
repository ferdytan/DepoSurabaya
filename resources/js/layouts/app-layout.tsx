import AppLayoutTemplate from '@/layouts/app/app-sidebar-layout';
import { type BreadcrumbItem } from '@/types';
import { usePage } from '@inertiajs/react';
import { useEffect, useState, type ReactNode } from 'react';

interface AppLayoutProps {
    children: ReactNode;
    breadcrumbs?: BreadcrumbItem[];
}

export default ({ children, breadcrumbs, ...props }: AppLayoutProps) => {
    const { errors } = usePage<{ errors?: Record<string, string> }>().props;
    const sessionError = errors?.session;
    const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

    useEffect(() => {
        if (!sessionError) {
            setSecondsLeft(null);
            return;
        }
        setSecondsLeft(3);
    }, [sessionError]);

    useEffect(() => {
        if (secondsLeft === null) return;
        if (secondsLeft <= 0) {
            window.location.reload();
            return;
        }
        const timer = setTimeout(() => setSecondsLeft((prev) => (prev !== null ? prev - 1 : null)), 1000);
        return () => clearTimeout(timer);
    }, [secondsLeft]);

    return (
        <AppLayoutTemplate breadcrumbs={breadcrumbs} {...props}>
            {sessionError && (
                <div className="mx-4 mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-xs">
                    {sessionError} Halaman akan dimuat ulang otomatis dalam{' '}
                    <span className="font-bold">{secondsLeft ?? 3}</span> detik...
                </div>
            )}
            {children}
        </AppLayoutTemplate>
    );
};
