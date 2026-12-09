'use client'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Users, Calendar } from 'lucide-react'
import Link from 'next/link'
import { useAdminI18n } from '@/lib/admin-i18n/context'

// Plain links: the agenda and clients pages cannot open their "new" form from a URL, so the buttons do not promise one.
export function QuickActions() {
    const { t } = useAdminI18n()
    const dashboardT = t('dashboard')

    return (
        <Card className="border-none shadow-sm">
            <CardHeader>
                <CardTitle>{dashboardT.quickActions.title}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
                <Button asChild className="w-full justify-start bg-[#C48B7F] hover:bg-[#A66D60]">
                    <Link href="/admin/agenda">
                        <Calendar className="mr-2 h-4 w-4" />
                        {dashboardT.quickActions.viewFullSchedule}
                    </Link>
                </Button>
                <Button asChild variant="outline" className="w-full justify-start border-[#C48B7F] text-[#C48B7F] hover:bg-[#F9F1F0]">
                    <Link href="/admin/clientes">
                        <Users className="mr-2 h-4 w-4" />
                        {t('common').clients}
                    </Link>
                </Button>
            </CardContent>
        </Card>
    )
}
