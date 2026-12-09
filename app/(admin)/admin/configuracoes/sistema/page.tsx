'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
    Save,
    Loader2,
    ChevronLeft,
    Clock,
    CalendarCheck,
    Users,
    DollarSign,
    ShieldCheck
} from 'lucide-react'
import { toast } from 'sonner'
import { SettingsLoadError } from '@/components/admin/settings-load-error'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import { getBusinessSettingsByGrupo, saveBusinessSettings, DEFAULT_SETTINGS, type BusinessSettings } from '@/lib/business-config'
import { ConfigLinkCard } from '@/components/admin/config-link-card'

export default function SistemaConfigPage() {
    const { t } = useAdminI18n()
    const settingsT = t('settings')
    const router = useRouter()
    const [isLoading, setIsLoading] = useState(true)
    const [loadFailed, setLoadFailed] = useState(false)
    const [isSaving, setIsSaving] = useState(false)
    const [config, setConfig] = useState<BusinessSettings>(DEFAULT_SETTINGS)

    const loadConfig = useCallback(async () => {
        setIsLoading(true)
        try {
            const data = await getBusinessSettingsByGrupo('sistema')
            setConfig((prev) => ({ ...prev, ...data }))
            setLoadFailed(false)
        } catch (error) {
            console.error('Error loading settings:', error)
            setLoadFailed(true)
            toast.error(settingsT.loadError)
        } finally {
            setIsLoading(false)
        }
    }, [])

    useEffect(() => {
        loadConfig()
    }, [loadConfig])

    const handleSave = async () => {
        setIsSaving(true)
        try {
            // only what this page shows: removed fields keep their stored values
            const { operating_start, operating_end, booking_buffer_minutes, desconto_weekly, desconto_biweekly, desconto_monthly } = config
            await saveBusinessSettings({ operating_start, operating_end, booking_buffer_minutes, desconto_weekly, desconto_biweekly, desconto_monthly }, 'sistema')
            toast.success(settingsT.saved)
        } catch (error) {
            console.error('Error saving system config:', error)
            toast.error(settingsT.error)
        } finally {
            setIsSaving(false)
        }
    }

    if (isLoading) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <Loader2 className="w-8 h-8 animate-spin text-brandy-rose-500" />
            </div>
        )
    }

    if (loadFailed) {
        return <SettingsLoadError message={settingsT.loadError} retryLabel={settingsT.reloadSettings} onRetry={loadConfig} />
    }

    return (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => router.push('/admin/configuracoes')}
                        className="rounded-full shadow-sm bg-white border border-gray-100 hover:bg-gray-50"
                    >
                        <ChevronLeft className="w-5 h-5" />
                    </Button>
                    <div>
                        <h1 className="font-heading text-2xl text-foreground">{settingsT.system.title}</h1>
                        <p className="text-sm text-muted-foreground">{settingsT.system.subtitle}</p>
                    </div>
                </div>
                <Button onClick={handleSave} disabled={isSaving} className="gap-2 bg-brandy-rose-500 hover:bg-brandy-rose-600 shadow-sm">
                    {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    {settingsT.saveChanges}
                </Button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Horários de Operação */}
                <Card className="shadow-sm border-gray-100 bg-white">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-lg text-gray-900">
                            <Clock className="w-5 h-5 text-brandy-rose-500" />
                            {settingsT.system.sections.hours}
                        </CardTitle>
                        <CardDescription className="text-gray-500">{settingsT.system.sections.hoursDesc}</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-6">
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label className="text-gray-700">{settingsT.system.fields.operatingStart}</Label>
                                <Input
                                    type="time"
                                    value={config.operating_start}
                                    onChange={(e) => setConfig({ ...config, operating_start: e.target.value })}
                                    className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-gray-700">{settingsT.system.fields.operatingEnd}</Label>
                                <Input
                                    type="time"
                                    value={config.operating_end}
                                    onChange={(e) => setConfig({ ...config, operating_end: e.target.value })}
                                    className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* Regras de Agendamento */}
                <Card className="shadow-sm border-gray-100 bg-white">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-lg text-gray-900">
                            <CalendarCheck className="w-5 h-5 text-brandy-rose-500" />
                            {settingsT.system.sections.booking}
                        </CardTitle>
                        <CardDescription className="text-gray-500">{settingsT.system.sections.bookingDesc}</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-2">
                                <Label className="text-gray-700">Buffer Inter-services</Label>
                                <div className="flex items-center gap-2">
                                    <Input
                                        type="number"
                                        step="5"
                                        value={config.booking_buffer_minutes}
                                        onChange={(e) => setConfig({ ...config, booking_buffer_minutes: parseInt(e.target.value) })}
                                        className="w-24 bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                                    />
                                    <span className="text-xs text-muted-foreground font-medium">min</span>
                                </div>
                                <p className="text-[10px] text-gray-400">Tempo de deslocamento entre serviços na agenda</p>
                        </div>
                    </CardContent>
                </Card>

                {/* Descontos Recorrentes */}
                <Card className="shadow-sm border-gray-100 bg-white lg:col-span-2">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-lg text-gray-900">
                            <DollarSign className="w-5 h-5 text-brandy-rose-500" />
                            Descontos para Planos Recorrentes
                        </CardTitle>
                        <CardDescription className="text-gray-500">Defina os descontos automáticos aplicados no checkout para serviços recorrentes.</CardDescription>
                    </CardHeader>
                    <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                        <div className="space-y-2">
                            <Label className="text-gray-700">Weekly (Semanal)</Label>
                            <div className="relative">
                                <Input
                                    type="number"
                                    value={config.desconto_weekly}
                                    onChange={(e) => setConfig({ ...config, desconto_weekly: parseInt(e.target.value) })}
                                    className="pr-8"
                                />
                                <span className="absolute right-3 top-2.5 text-sm text-gray-400">%</span>
                            </div>
                        </div>
                        <div className="space-y-2">
                            <Label className="text-gray-700">Bi-Weekly (Quinzenal)</Label>
                            <div className="relative">
                                <Input
                                    type="number"
                                    value={config.desconto_biweekly}
                                    onChange={(e) => setConfig({ ...config, desconto_biweekly: parseInt(e.target.value) })}
                                    className="pr-8"
                                />
                                <span className="absolute right-3 top-2.5 text-sm text-gray-400">%</span>
                            </div>
                        </div>
                        <div className="space-y-2">
                            <Label className="text-gray-700">Monthly (Mensal)</Label>
                            <div className="relative">
                                <Input
                                    type="number"
                                    value={config.desconto_monthly}
                                    onChange={(e) => setConfig({ ...config, desconto_monthly: parseInt(e.target.value) })}
                                    className="pr-8"
                                />
                                <span className="absolute right-3 top-2.5 text-sm text-gray-400">%</span>
                            </div>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* Links Relacionados */}
            <div className="pt-10 border-t border-gray-100">
                <h2 className="text-xl font-heading font-semibold mb-6 text-gray-900">{settingsT.system.relatedLinks.title}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                    <ConfigLinkCard
                        href="/admin/equipe"
                        icon={Users}
                        title={settingsT.system.relatedLinks.team}
                        description={settingsT.system.relatedLinks.teamDesc}
                        className="py-6 bg-white border-gray-200"
                    />
                    <ConfigLinkCard
                        href="/admin/financeiro"
                        icon={DollarSign}
                        title={settingsT.system.relatedLinks.pricing}
                        description={settingsT.system.relatedLinks.pricingDesc}
                        className="py-6 bg-white border-gray-200"
                    />
                    <ConfigLinkCard
                        href="/admin/agenda"
                        icon={ShieldCheck}
                        title={settingsT.system.relatedLinks.policies}
                        description={settingsT.system.relatedLinks.policiesDesc}
                        className="py-6 bg-white border-gray-200"
                    />
                </div>
            </div>
        </div>
    )
}


