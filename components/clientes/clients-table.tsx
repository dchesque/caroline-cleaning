'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import {
    MoreHorizontal,
    Eye,
    Pencil,
    Archive,
    Phone,
    MessageSquare,
    UserCheck,
    UserX,
    UserMinus,
    Clock
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import { formatPhoneUS, normalizePhone } from '@/lib/formatters'
import { archiveClient, setClientStatus } from '@/lib/archive-client'

export interface Client {
    id: string
    nome: string
    telefone: string
    email?: string
    status: string
    frequencia?: string
    endereco_completo?: string
    cidade?: string
}

interface ClientsTableProps {
    clients: Client[]
    isLoading: boolean
    onRefresh?: () => void
}

// Configurações de status e frequencia movidas para dentro do componente para usar i18n

export function ClientsTable({ clients, isLoading, onRefresh }: ClientsTableProps) {
    const { t } = useAdminI18n()
    const clientsT = t('clients')
    const common = t('common')

    const statusConfig: Record<string, { label: string; color: string }> = {
        lead: { label: clientsT.status.lead, color: 'bg-blue-100 text-blue-700' },
        ativo: { label: clientsT.status.active, color: 'bg-green-100 text-green-700' },
        pausado: { label: clientsT.status.paused, color: 'bg-yellow-100 text-yellow-700' },
        cancelado: { label: clientsT.status.cancelled, color: 'bg-red-100 text-red-700' },
        inativo: { label: clientsT.status.inactive, color: 'bg-gray-100 text-gray-700' },
    }

    const frequenciaLabels: Record<string, string> = {
        weekly: clientsT.frequency.weekly,
        biweekly: clientsT.frequency.biweekly,
        monthly: clientsT.frequency.monthly,
        one_time: clientsT.frequency.oneTime,
    }

    const router = useRouter()
    const supabase = createClient()
    const [deletingClient, setDeletingClient] = useState<Client | null>(null)
    const [isDeleting, setIsDeleting] = useState(false)

    // Função para alterar status
    const handleStatusChange = async (clientId: string, newStatus: string) => {
        try {
            // 'pausado' and 'cancelado' also turn the recurrences off (setClientStatus)
            const outcome = await setClientStatus(supabase, clientId, newStatus)
            if (outcome.result !== 'ok') {
                toast.error(outcome.result === 'status_failed' ? clientsT.statusChange.failedAfterRecurrences(outcome.recurrences) : clientsT.statusChange.failed)
                if (outcome.result === 'status_failed') onRefresh?.()
                return
            }

            const done = `${clientsT.table.changeStatus}: ${statusConfig[newStatus as keyof typeof statusConfig]?.label}`
            if (outcome.stopped) {
                // stays on screen until dismissed: it tells the admin what is still left to do by hand
                toast.warning(done, { description: clientsT.statusChange.stopped(outcome.stopped.recurrences, outcome.stopped.futureVisits), duration: Infinity, closeButton: true })
            } else if (outcome.plansOff !== undefined && outcome.plansOff !== 0) {
                // 'ativo' turns no plan back on: said here, and it stays until dismissed, or no visit would ever appear
                toast.warning(done, { description: clientsT.statusChange.activeWithoutPlan(outcome.plansOff), duration: Infinity, closeButton: true })
            } else {
                toast.success(done)
            }
            onRefresh?.()
        } catch (error) {
            console.error('Error updating status:', error instanceof Error ? error.name : 'unknown')
            toast.error(clientsT.statusChange.failed)
        }
    }

    // Arquiva o cliente (não apaga: o histórico dele continua na Agenda e no Financeiro)
    const handleDelete = async () => {
        if (!deletingClient) return

        setIsDeleting(true)
        try {
            const result = await archiveClient(supabase, deletingClient.id)
            if (result !== 'ok') {
                // stays open: nothing is reported as done
                toast.error(result === 'archive_failed' ? clientsT.deleteDialog.failedAfterRecurrences : clientsT.deleteDialog.failed)
                return
            }

            toast.success(clientsT.deleteDialog.done)
            setDeletingClient(null)
            onRefresh?.()
        } catch (error) {
            console.error('Error archiving client:', error instanceof Error ? error.name : 'unknown')
            toast.error(clientsT.deleteDialog.failed)
        } finally {
            setIsDeleting(false)
        }
    }

    // SMS / WhatsApp: os links só existem para um telefone que normaliza para 10 dígitos
    const handleSMS = (phone: string) => {
        window.open(`sms:+1${phone}`, '_blank')
    }

    const handleWhatsApp = (phone: string) => {
        window.open(`https://wa.me/1${phone}`, '_blank')
    }

    if (isLoading) {
        return (
            <div className="space-y-3">
                {[...Array(5)].map((_, i) => (
                    <Skeleton key={i} className="h-16 w-full" />
                ))}
            </div>
        )
    }

    if (clients.length === 0) {
        return (
            <div className="text-center py-12 text-muted-foreground">
                {clientsT.table.noResults}
            </div>
        )
    }

    return (
        <>
            {/* Desktop Table */}
            <div className="hidden md:block rounded-md border">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>{clientsT.table.name}</TableHead>
                            <TableHead>{clientsT.table.phone}</TableHead>
                            <TableHead>{clientsT.table.city}</TableHead>
                            <TableHead>{clientsT.table.status}</TableHead>
                            <TableHead>{clientsT.table.frequency}</TableHead>
                            <TableHead className="w-[70px]"></TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {clients.map((client) => {
                            const status = statusConfig[client.status as keyof typeof statusConfig] || statusConfig.lead
                            const phone = normalizePhone(client.telefone || '')
                            return (
                                <TableRow key={client.id} className="cursor-pointer hover:bg-muted/50">
                                    <TableCell
                                        className="font-medium"
                                        onClick={() => router.push(`/admin/clientes/${client.id}`)}
                                    >
                                        {client.nome}
                                    </TableCell>
                                    <TableCell onClick={() => router.push(`/admin/clientes/${client.id}`)}>
                                        {formatPhoneUS(client.telefone)}
                                    </TableCell>
                                    <TableCell onClick={() => router.push(`/admin/clientes/${client.id}`)}>
                                        {client.cidade || '-'}
                                    </TableCell>
                                    <TableCell onClick={() => router.push(`/admin/clientes/${client.id}`)}>
                                        <Badge className={cn('font-normal', status.color)}>
                                            {status.label}
                                        </Badge>
                                    </TableCell>
                                    <TableCell onClick={() => router.push(`/admin/clientes/${client.id}`)}>
                                        {client.frequencia ? frequenciaLabels[client.frequencia] || client.frequencia : '-'}
                                    </TableCell>
                                    <TableCell>
                                        <DropdownMenu>
                                            <DropdownMenuTrigger asChild>
                                                <Button variant="ghost" className="h-8 w-8 p-0">
                                                    <MoreHorizontal className="h-4 w-4" />
                                                </Button>
                                            </DropdownMenuTrigger>
                                            <DropdownMenuContent align="end" className="w-48">
                                                <DropdownMenuLabel>{clientsT.table.actions}</DropdownMenuLabel>
                                                <DropdownMenuSeparator />

                                                <DropdownMenuItem onClick={() => router.push(`/admin/clientes/${client.id}`)}>
                                                    <Eye className="mr-2 h-4 w-4" />
                                                    {clientsT.table.viewDetails}
                                                </DropdownMenuItem>
                                                <DropdownMenuItem onClick={() => router.push(`/admin/clientes/${client.id}?edit=true`)}>
                                                    <Pencil className="mr-2 h-4 w-4" />
                                                    {clientsT.table.edit}
                                                </DropdownMenuItem>

                                                <DropdownMenuSeparator />

                                                {phone && (
                                                    <>
                                                        <DropdownMenuItem onClick={() => handleSMS(phone)}>
                                                            <MessageSquare className="mr-2 h-4 w-4" />
                                                            {clientsT.table.sendSms}
                                                        </DropdownMenuItem>
                                                        <DropdownMenuItem onClick={() => handleWhatsApp(phone)}>
                                                            <Phone className="mr-2 h-4 w-4" />
                                                            {clientsT.table.whatsapp}
                                                        </DropdownMenuItem>

                                                        <DropdownMenuSeparator />
                                                    </>
                                                )}

                                                {/* Submenu de Status */}
                                                <DropdownMenuSub>
                                                    <DropdownMenuSubTrigger>
                                                        <UserCheck className="mr-2 h-4 w-4" />
                                                        {clientsT.table.changeStatus}
                                                    </DropdownMenuSubTrigger>
                                                    <DropdownMenuSubContent>
                                                        <DropdownMenuItem onClick={() => handleStatusChange(client.id, 'lead')}>
                                                            <Clock className="mr-2 h-4 w-4 text-blue-500" />
                                                            {clientsT.status.lead}
                                                        </DropdownMenuItem>
                                                        <DropdownMenuItem onClick={() => handleStatusChange(client.id, 'ativo')}>
                                                            <UserCheck className="mr-2 h-4 w-4 text-green-500" />
                                                            {clientsT.status.active}
                                                        </DropdownMenuItem>
                                                        <DropdownMenuItem onClick={() => handleStatusChange(client.id, 'pausado')}>
                                                            <UserMinus className="mr-2 h-4 w-4 text-yellow-500" />
                                                            {clientsT.status.paused}
                                                        </DropdownMenuItem>
                                                        <DropdownMenuItem onClick={() => handleStatusChange(client.id, 'cancelado')}>
                                                            <UserX className="mr-2 h-4 w-4 text-red-500" />
                                                            {clientsT.status.cancelled}
                                                        </DropdownMenuItem>
                                                        <DropdownMenuItem onClick={() => handleStatusChange(client.id, 'inativo')}>
                                                            <UserMinus className="mr-2 h-4 w-4 text-gray-500" />
                                                            {clientsT.status.inactive}
                                                        </DropdownMenuItem>
                                                    </DropdownMenuSubContent>
                                                </DropdownMenuSub>

                                                <DropdownMenuSeparator />

                                                <DropdownMenuItem
                                                    onClick={() => setDeletingClient(client)}
                                                    className="text-red-600 focus:text-red-600"
                                                >
                                                    <Archive className="mr-2 h-4 w-4" />
                                                    {clientsT.table.delete}
                                                </DropdownMenuItem>
                                            </DropdownMenuContent>
                                        </DropdownMenu>
                                    </TableCell>
                                </TableRow>
                            )
                        })}
                    </TableBody>
                </Table>
            </div>

            {/* Mobile Card View */}
            <div className="md:hidden space-y-4">
                {clients.map((client) => {
                    const status = statusConfig[client.status as keyof typeof statusConfig] || statusConfig.lead
                    const phone = normalizePhone(client.telefone || '')
                    return (
                        <div
                            key={client.id}
                            className="bg-white rounded-lg border p-4 space-y-3"
                        >
                            <div className="flex justify-between items-start">
                                <div onClick={() => router.push(`/admin/clientes/${client.id}`)}>
                                    <p className="font-semibold">{client.nome}</p>
                                    <p className="text-sm text-muted-foreground">{formatPhoneUS(client.telefone)}</p>
                                </div>
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <Button variant="ghost" size="sm">
                                            <MoreHorizontal className="h-4 w-4" />
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end">
                                        <DropdownMenuItem onClick={() => router.push(`/admin/clientes/${client.id}`)}>
                                            <Eye className="mr-2 h-4 w-4" /> {clientsT.table.viewDetails}
                                        </DropdownMenuItem>
                                        {phone && (
                                            <>
                                                <DropdownMenuItem onClick={() => handleSMS(phone)}>
                                                    <MessageSquare className="mr-2 h-4 w-4" /> {clientsT.table.sendSms}
                                                </DropdownMenuItem>
                                                <DropdownMenuItem onClick={() => handleWhatsApp(phone)}>
                                                    <Phone className="mr-2 h-4 w-4" /> {clientsT.table.whatsapp}
                                                </DropdownMenuItem>
                                            </>
                                        )}
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                            onClick={() => setDeletingClient(client)}
                                            className="text-red-600"
                                        >
                                            <Archive className="mr-2 h-4 w-4" /> {clientsT.table.delete}
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            </div>
                            <div className="flex gap-2">
                                <Badge className={cn('font-normal', status.color)}>
                                    {status.label}
                                </Badge>
                                {client.frequencia && (
                                    <Badge variant="outline">
                                        {frequenciaLabels[client.frequencia] || client.frequencia}
                                    </Badge>
                                )}
                            </div>
                        </div>
                    )
                })}
            </div>

            {/* Delete Confirmation Dialog */}
            <Dialog open={!!deletingClient} onOpenChange={() => setDeletingClient(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{clientsT.deleteDialog.title}</DialogTitle>
                        <DialogDescription>
                            {clientsT.deleteDialog.description.split('{name}')[0]}
                            <strong>{deletingClient?.nome}</strong>
                            {clientsT.deleteDialog.description.split('{name}')[1]}
                            <br /><br />
                            {clientsT.deleteDialog.warning}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setDeletingClient(null)}>
                            {common.cancel}
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={handleDelete}
                            disabled={isDeleting}
                        >
                            {isDeleting ? clientsT.deleteDialog.deleting : clientsT.deleteDialog.confirm}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}
