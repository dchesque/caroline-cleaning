import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/supabase/server'
import { logger } from '@/lib/logger'

export async function GET(request: Request) {
    try {
        const session = await requireAdmin()
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { supabase } = session

        const { searchParams } = new URL(request.url)
        const tipo = searchParams.get('tipo') // 'receita' ou 'custo'

        let query = supabase
            .from('financeiro_categorias')
            .select('*')
            .eq('ativo', true)
            .order('nome')

        if (tipo) {
            query = query.eq('tipo', tipo)
        }

        const { data, error } = await query

        if (error) throw error

        return NextResponse.json(data)
    } catch (error) {
        logger.error('Error fetching categories', { error: error instanceof Error ? error.message : String(error) })
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
}

export async function POST(request: Request) {
    try {
        const session = await requireAdmin()
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { supabase } = session

        const body = await request.json()

        if (!body.nome || !body.tipo) {
            return NextResponse.json({ error: 'Nome e tipo são obrigatórios' }, { status: 400 })
        }

        const { data, error } = await supabase
            .from('financeiro_categorias')
            .insert([
                {
                    nome: body.nome,
                    tipo: body.tipo,
                    cor: body.cor || '#8E8E8E',
                    icone: body.icone || 'Tag',
                    ativo: true
                }
            ])
            .select()

        if (error) throw error

        return NextResponse.json(data[0])
    } catch (error) {
        logger.error('Error creating category', { error: error instanceof Error ? error.message : String(error) })
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
}
