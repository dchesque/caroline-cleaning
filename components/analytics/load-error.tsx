'use client'

import { Button } from '@/components/ui/button'
import { useAdminI18n } from '@/lib/admin-i18n/context'

/** Shown in place of cards and charts when a load fails, so zeros or a previous period never pass as the answer. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
    const { t } = useAdminI18n()
    return (
        <div className="flex flex-col items-center justify-center gap-3 min-h-[400px]">
            <p className="text-destructive">{message}</p>
            <Button variant="outline" size="sm" onClick={onRetry}>{t('common').tryAgain}</Button>
        </div>
    )
}
