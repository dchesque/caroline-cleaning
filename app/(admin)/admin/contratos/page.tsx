'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select'
import {
    Plus,
    Search,
    FileText,
    CheckCircle,
    Clock,
    XCircle,
    Eye,
    MoreHorizontal,
    Send
} from 'lucide-react'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { formatCurrency } from '@/lib/utils'
import { formatDate } from '@/lib/format-date'
import { priceAfterDiscount } from '@/lib/recurrence-form'
import { Skeleton } from '@/components/ui/skeleton'

const STATUS_CONTRACT = {
    pendente: { label: 'Pendente', variant: 'secondary', icon: FileText },
    enviado: { label: 'Enviado', variant: 'warning', icon: Clock },
    assinado: { label: 'Assinado', variant: 'success', icon: CheckCircle },
    cancelado: { label: 'Cancelado', variant: 'destructive', icon: XCircle },
    expirado: { label: 'Expirado', variant: 'outline', icon: XCircle },
} as const

interface ContractRow {
    id: string
    numero: string
    status: string
    cliente_id: string
    created_at: string
    data_inicio: string
    data_fim?: string | null
    valor_acordado: number
    desconto_percentual?: number | null
    frequencia: string
    clientes?: { nome?: string } | null
}

// What the customer signed: the agreed value after the discount.
const finalValue = (c: ContractRow) => priceAfterDiscount(c.valor_acordado, c.desconto_percentual)

export default function ContratosPage() {
    const { t } = useAdminI18n()
    const contractsT = t('contracts')
    const common = t('common')

    const [allContracts, setAllContracts] = useState<ContractRow[]>([])
    const [loadFailed, setLoadFailed] = useState(false)
    const [isLoading, setIsLoading] = useState(true)
    const [search, setSearch] = useState('')
    const [statusFilter, setStatusFilter] = useState('all')
    const supabase = createClient()

    useEffect(() => {
        const fetchContracts = async () => {
            setIsLoading(true)
            setLoadFailed(false)

            // Supabase returns at most 1000 rows per request: read page after page, or the oldest contracts
            // drop out of the list and of the totals. Only the columns the list shows (not the text or the signature image).
            const PAGE = 1000
            const rows: ContractRow[] = []
            for (let from = 0; ; from += PAGE) {
                let query = supabase
                    .from('contratos')
                    .select('id, numero, status, cliente_id, created_at, data_inicio, data_fim, valor_acordado, desconto_percentual, frequencia, clientes(nome)')
                    .order('created_at', { ascending: false })
                    .order('id')
                    .range(from, from + PAGE - 1)
                if (statusFilter !== 'all') query = query.eq('status', statusFilter)

                const { data, error } = await query
                if (error) {
                    console.error('Error loading contracts:', error.code)
                    setLoadFailed(true)
                    break
                }
                rows.push(...((data ?? []) as unknown as ContractRow[]))
                if (!data || data.length < PAGE) break
            }
            setAllContracts(rows)
            setIsLoading(false)
        }

        fetchContracts()
    }, [statusFilter, supabase])

    // The search runs here, over every row read (a cross-table ilike is not supported in Supabase .or()).
    const term = search.trim().toLowerCase()
    const contracts = term
        ? allContracts.filter(c => c.numero?.toLowerCase().includes(term) || c.clientes?.nome?.toLowerCase().includes(term))
        : allContracts

    // Stats
    const stats = {
        total: contracts.length,
        assinados: contracts.filter(c => c.status === 'assinado').length,
        pendentes: contracts.filter(c => c.status === 'pendente' || c.status === 'enviado').length,
        valorTotal: contracts
            .filter(c => c.status === 'assinado')
            .reduce((acc, c) => acc + finalValue(c), 0),
    }

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h1 className="font-heading text-h2 text-foreground">{contractsT.title}</h1>
                    <p className="text-body text-muted-foreground">
                        {contractsT.subtitle}
                    </p>
                </div>
                <Button asChild className="gap-2">
                    <Link href="/admin/contratos/novo">
                        <Plus className="w-4 h-4" />
                        {contractsT.newContract}
                    </Link>
                </Button>
            </div>

            {loadFailed && (
                <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                    {contractsT.loadFailed}
                </p>
            )}

            {/* Stats Cards */}
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center gap-4">
                            <div className="p-3 bg-primary/10 rounded-lg">
                                <FileText className="w-5 h-5 text-primary" />
                            </div>
                            <div>
                                <p className="text-caption text-muted-foreground">{contractsT.stats.total}</p>
                                <p className="text-h3 font-semibold">{stats.total}</p>
                            </div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center gap-4">
                            <div className="p-3 bg-success/10 rounded-lg">
                                <CheckCircle className="w-5 h-5 text-success" />
                            </div>
                            <div>
                                <p className="text-caption text-muted-foreground">{contractsT.stats.signed}</p>
                                <p className="text-h3 font-semibold">{stats.assinados}</p>
                            </div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center gap-4">
                            <div className="p-3 bg-warning/10 rounded-lg">
                                <Clock className="w-5 h-5 text-warning" />
                            </div>
                            <div>
                                <p className="text-caption text-muted-foreground">{contractsT.stats.pending}</p>
                                <p className="text-h3 font-semibold">{stats.pendentes}</p>
                            </div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="pt-6">
                        <div className="flex items-center gap-4">
                            <div className="p-3 bg-brandy-rose-100 rounded-lg">
                                <FileText className="w-5 h-5 text-brandy-rose-600" />
                            </div>
                            <div>
                                <p className="text-caption text-muted-foreground">{contractsT.stats.totalValue}</p>
                                <p className="text-h3 font-semibold">{formatCurrency(stats.valorTotal)}</p>
                            </div>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* Filters */}
            <div className="flex flex-col sm:flex-row gap-4">
                <div className="relative flex-1 max-w-md">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                        placeholder={contractsT.filters.search}
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="pl-9 bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                    />
                </div>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-[180px] bg-white border-gray-200 shadow-sm">
                        <SelectValue placeholder={contractsT.filters.statusPlaceholder || "Status"} />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">{common.all}</SelectItem>
                        {Object.entries(STATUS_CONTRACT).map(([key, value]) => (
                            <SelectItem key={key} value={key}>
                                {value.label}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>

            {/* Table */}
            <Card>
                <CardContent className="p-0">
                    {isLoading ? (
                        <div className="p-6 space-y-4">
                            {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-16" />)}
                        </div>
                    ) : contracts.length === 0 ? (
                        <div className="text-center py-12">
                            <FileText className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
                            <p className="text-muted-foreground">{common.noResults}</p>
                        </div>
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>{contractsT.table.contract}</TableHead>
                                    <TableHead>{contractsT.table.client}</TableHead>
                                    <TableHead>{contractsT.table.value}</TableHead>
                                    <TableHead>{contractsT.table.period}</TableHead>
                                    <TableHead>{contractsT.table.status}</TableHead>
                                    <TableHead className="w-[50px]"></TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {contracts.map((contract) => {
                                    const statusConfig = STATUS_CONTRACT[contract.status as keyof typeof STATUS_CONTRACT]
                                    const StatusIcon = statusConfig?.icon

                                    return (
                                        <TableRow key={contract.id}>
                                            <TableCell>
                                                <div>
                                                    <p className="font-medium">#{contract.numero}</p>
                                                    <p className="text-caption text-muted-foreground">
                                                        {formatDate(contract.created_at)}
                                                    </p>
                                                </div>
                                            </TableCell>
                                            <TableCell>
                                                <Link
                                                    href={`/admin/clientes/${contract.cliente_id}`}
                                                    className="hover:text-brandy-rose-600 font-medium"
                                                >
                                                    {contract.clientes?.nome}
                                                </Link>
                                            </TableCell>
                                            <TableCell>
                                                <p className="font-medium">{formatCurrency(finalValue(contract))}</p>
                                                <p className="text-caption text-muted-foreground capitalize">
                                                    {contract.frequencia}
                                                </p>
                                            </TableCell>
                                            <TableCell>
                                                <p className="text-body-sm">
                                                    {formatDate(contract.data_inicio)}
                                                </p>
                                                {contract.data_fim && (
                                                    <p className="text-caption text-muted-foreground">
                                                        até {formatDate(contract.data_fim)}
                                                    </p>
                                                )}
                                            </TableCell>
                                            <TableCell>
                                                <Badge variant={statusConfig?.variant} className="gap-1">
                                                    {StatusIcon && <StatusIcon className="w-3 h-3" />}
                                                    {statusConfig?.label}
                                                </Badge>
                                            </TableCell>
                                            <TableCell>
                                                <DropdownMenu>
                                                    <DropdownMenuTrigger asChild>
                                                        <Button variant="ghost" size="icon">
                                                            <MoreHorizontal className="w-4 h-4" />
                                                        </Button>
                                                    </DropdownMenuTrigger>
                                                    <DropdownMenuContent align="end">
                                                        <DropdownMenuItem asChild>
                                                            <Link href={`/admin/contratos/${contract.id}`}>
                                                                <Eye className="w-4 h-4 mr-2" />
                                                                {common.view}
                                                            </Link>
                                                        </DropdownMenuItem>
                                                        {contract.status === 'pendente' && (
                                                            <DropdownMenuItem asChild>
                                                                <Link href={`/admin/contratos/${contract.id}`}>
                                                                    <Send className="w-4 h-4 mr-2 text-brandy-rose-600" />
                                                                    Enviar p/ Assinar
                                                                </Link>
                                                            </DropdownMenuItem>
                                                        )}
                                                    </DropdownMenuContent>
                                                </DropdownMenu>
                                            </TableCell>
                                        </TableRow>
                                    )
                                })}
                            </TableBody>
                        </Table>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}
