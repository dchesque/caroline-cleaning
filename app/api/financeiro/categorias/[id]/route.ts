import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/supabase/server'
import { logger } from '@/lib/logger'

export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await requireAdmin()
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { supabase } = session

        const body = await request.json()
        const { id } = await params // Await params in newer Next.js

        // Field allow-list to prevent mass assignment
        const allowedFields = ['nome', 'tipo', 'descricao', 'ativo', 'cor', 'icone'] as const
        const sanitizedBody: Record<string, unknown> = {}
        for (const field of allowedFields) {
            if (field in body) {
                sanitizedBody[field] = body[field]
            }
        }

        if (Object.keys(sanitizedBody).length === 0) {
            return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
        }

        const { data, error } = await supabase
            .from('financeiro_categorias')
            .update(sanitizedBody)
            .eq('id', id)
            .select()

        if (error) throw error

        return NextResponse.json(data[0])
    } catch (error) {
        logger.error('Error updating category', { error: error instanceof Error ? error.message : String(error) })
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
}

export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await requireAdmin()
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { supabase } = session

        const { id } = await params

        // Soft delete: apenas desativar
        const { error } = await supabase
            .from('financeiro_categorias')
            .update({ ativo: false })
            .eq('id', id)

        if (error) throw error

        return NextResponse.json({ success: true })
    } catch (error) {
        logger.error('Error deleting category', { error: error instanceof Error ? error.message : String(error) })
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
}
