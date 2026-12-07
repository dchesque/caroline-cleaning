'use client'

import { useEffect } from 'react'
import { AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAdminI18n } from '@/lib/admin-i18n/context'

export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    const { t } = useAdminI18n()
    const common = t('common')

    // Only the digest is logged; the message/stack never reach the user.
    useEffect(() => {
        console.error('Admin error', error.digest)
    }, [error])

    return (
        <div className="flex flex-col items-center justify-center gap-4 py-24 text-center">
            <AlertCircle className="w-8 h-8 text-destructive" />
            <p className="text-sm text-muted-foreground">{common.error}</p>
            <Button onClick={reset}>{common.tryAgain}</Button>
        </div>
    )
}
