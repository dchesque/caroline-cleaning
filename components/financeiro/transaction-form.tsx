'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { todayNY } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { FORMAS_PAGAMENTO } from './constants'
import { CategoryQuickForm } from './category-quick-form'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import type { FinanceTransaction, FinanceCategory } from './types'

/** WhatsApp alert to the owners that a payment came in. Fire-and-forget: it never blocks or fails the save. */
export function notifyPaymentReceived(data: {
    name?: string | null
    amount: number
    method?: string | null
    description?: string | null
    date?: string
}) {
    fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'paymentReceived', data: { ...data, name: data.name || 'Avulso' } }),
    }).catch(() => {})
}

interface TransactionFormProps {
    type: 'receita' | 'custo'
    transaction?: FinanceTransaction | null
    open: boolean
    onOpenChange: (open: boolean) => void
    onSuccess: () => void
}

export function TransactionForm({
    type,
    transaction,
    open,
    onOpenChange,
    onSuccess
}: TransactionFormProps) {
    const { t } = useAdminI18n()
    const txT = t('finance_transaction')
    const [loading, setLoading] = useState(false)
    const [formData, setFormData] = useState({
        categoria: '',
        subcategoria: '',
        descricao: '',
        valor: '',
        data: todayNY(),
        forma_pagamento: '',
        status: 'pendente',
        cliente_id: 'null'
    })
    const [clientes, setClientes] = useState<{ id: string; nome: string }[]>([])
    const [dbCategories, setDbCategories] = useState<FinanceCategory[]>([])
    const supabase = createClient()

    useEffect(() => {
        if (transaction) {
            setFormData({
                categoria: transaction.categoria,
                subcategoria: transaction.subcategoria || '',
                descricao: transaction.descricao || '',
                valor: transaction.valor.toString(),
                data: transaction.data,
                forma_pagamento: transaction.forma_pagamento || '',
                status: transaction.status || 'pendente',
                cliente_id: transaction.cliente_id || 'null'
            })
        } else {
            setFormData({
                categoria: '',
                subcategoria: '',
                descricao: '',
                valor: '',
                data: todayNY(),
                forma_pagamento: '',
                status: type === 'receita' ? 'pendente' : 'pago',
                cliente_id: 'null'
            })
        }
    }, [transaction, open, type])

    const fetchCategories = useCallback(async () => {
        const { data } = await supabase
            .from('financeiro_categorias')
            .select('*')
            .eq('tipo', type)
            .eq('ativo', true)
            .order('nome')

        if (data) setDbCategories(data)
    }, [supabase, type])

    useEffect(() => {
        if (open) {
            fetchCategories()
        }
    }, [open, fetchCategories])

    useEffect(() => {
        if (type === 'receita') {
            const fetchClientes = async () => {
                const { data } = await supabase
                    .from('clientes')
                    .select('id, nome')
                    .is('deleted_at', null)
                    .order('nome')

                if (data) setClientes(data)
            }
            fetchClientes()
        }
    }, [type, supabase])

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setLoading(true)

        try {
            const valor = parseFloat(formData.valor)
            if (isNaN(valor)) {
                toast.error(txT.invalidValue)
                setLoading(false)
                return
            }

            const payload: Record<string, string | number | null> = {
                tipo: type,
                categoria: formData.categoria,
                subcategoria: formData.subcategoria || null,
                descricao: formData.descricao,
                valor: valor,
                data: formData.data,
                forma_pagamento: formData.forma_pagamento || null,
                status: formData.status,
            }

            if (type === 'receita') {
                payload.cliente_id = formData.cliente_id === 'null' ? null : formData.cliente_id
            }

            if (transaction) {
                const { error } = await supabase
                    .from('financeiro')
                    .update(payload)
                    .eq('id', transaction.id)

                if (error) throw error
                toast.success(type === 'receita' ? txT.revenueUpdated : txT.expenseUpdated)
            } else {
                const { error } = await supabase
                    .from('financeiro')
                    .insert(payload)

                if (error) throw error
                toast.success(type === 'receita' ? txT.revenueCreated : txT.expenseCreated)
            }

            // Tell the owners when a revenue becomes paid: created paid, or edited into paid
            if (type === 'receita' && formData.status === 'pago' && transaction?.status !== 'pago') {
                notifyPaymentReceived({
                    name: clientes.find(c => c.id === formData.cliente_id)?.nome,
                    amount: valor,
                    method: formData.forma_pagamento,
                    description: formData.descricao,
                    date: formData.data,
                })
            }

            onSuccess()
            onOpenChange(false)
        } catch (error) {
            console.error(error)
            toast.error(txT.saveError)
        } finally {
            setLoading(false)
        }
    }

    const dialogTitle = transaction
        ? (type === 'receita' ? txT.editRevenue : txT.editExpense)
        : (type === 'receita' ? txT.newRevenue : txT.newExpense)

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-[425px]">
                <DialogHeader>
                    <DialogTitle>{dialogTitle}</DialogTitle>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4">

                    {/* Cliente Select (Only for Receita) */}
                    {type === 'receita' && (
                        <div className="space-y-2">
                            <Label>{txT.clientOptional}</Label>
                            <Select
                                value={formData.cliente_id}
                                onValueChange={(val) => setFormData({ ...formData, cliente_id: val })}
                            >
                                <SelectTrigger className="bg-white border-gray-200 shadow-sm">
                                    <SelectValue placeholder={txT.selectClient} />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="null">{txT.noneWalkIn}</SelectItem>
                                    {clientes.map(cliente => (
                                        <SelectItem key={cliente.id} value={cliente.id}>
                                            {cliente.nome}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    )}

                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <Label>{txT.category}</Label>
                            <div className="flex gap-2">
                                <Select
                                    value={formData.categoria}
                                    onValueChange={(val) => setFormData({ ...formData, categoria: val })}
                                    required
                                >
                                    <SelectTrigger className="flex-1 bg-white border-gray-200 shadow-sm">
                                        <SelectValue placeholder={txT.select} />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {dbCategories.map(cat => (
                                            <SelectItem key={cat.id} value={cat.nome}>
                                                {cat.nome}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <CategoryQuickForm
                                    tipo={type}
                                    onSuccess={(newCat) => {
                                        setDbCategories(prev => [...prev, newCat].sort((a, b) => a.nome.localeCompare(b.nome)))
                                        setFormData(prev => ({ ...prev, categoria: newCat.nome }))
                                    }}
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label>{txT.value}</Label>
                            <Input
                                type="number"
                                step="0.01"
                                placeholder="0.00"
                                value={formData.valor}
                                onChange={(e) => setFormData({ ...formData, valor: e.target.value })}
                                required
                                className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                            />
                        </div>
                    </div>

                    <div className="space-y-2">
                        <Label>{txT.description}</Label>
                        <Input
                            value={formData.descricao}
                            onChange={(e) => setFormData({ ...formData, descricao: e.target.value })}
                            placeholder={txT.descriptionPlaceholder}
                            required
                            className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <Label>{txT.date}</Label>
                            <Input
                                type="date"
                                value={formData.data}
                                onChange={(e) => setFormData({ ...formData, data: e.target.value })}
                                required
                                className="bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400"
                            />
                        </div>

                        <div className="space-y-2">
                            <Label>{txT.payment}</Label>
                            <Select
                                value={formData.forma_pagamento || 'null'}
                                onValueChange={(val) => setFormData({ ...formData, forma_pagamento: val === 'null' ? '' : val })}
                            >
                                <SelectTrigger className="bg-white border-gray-200 shadow-sm">
                                    <SelectValue placeholder={txT.select} />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="null">{txT.paymentNone}</SelectItem>
                                    {FORMAS_PAGAMENTO.map(forma => (
                                        <SelectItem key={forma.value} value={forma.value}>
                                            {forma.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    </div>

                    {type === 'receita' && (
                        <div className="space-y-2">
                            <Label>{txT.status}</Label>
                            <Select
                                value={formData.status}
                                onValueChange={(val) => setFormData({ ...formData, status: val })}
                            >
                                <SelectTrigger className="bg-white border-gray-200 shadow-sm">
                                    <SelectValue placeholder={txT.select} />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="pendente">{txT.statusPending}</SelectItem>
                                    <SelectItem value="pago">{txT.statusPaid}</SelectItem>
                                    <SelectItem value="cancelado">{txT.statusCancelled}</SelectItem>
                                    <SelectItem value="reembolsado">{txT.statusRefunded}</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                    )}

                    <DialogFooter className="pt-4">
                        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                            {txT.cancel}
                        </Button>
                        <Button type="submit" disabled={loading} className="bg-primary hover:bg-primary/90">
                            {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                            {txT.save}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
