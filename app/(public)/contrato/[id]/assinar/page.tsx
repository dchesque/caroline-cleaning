import { createAdminClient } from '@/lib/supabase/server'
import { logger } from '@/lib/logger'
import { CheckCircle, AlertCircle } from 'lucide-react'
import { SignForm } from './sign-form'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function Message({ ok, title, text }: { ok: boolean; title: string; text: string }) {
    const Icon = ok ? CheckCircle : AlertCircle
    return (
        <div className="flex flex-col items-center justify-center min-h-screen p-6 bg-pampas">
            <div className="bg-white p-8 rounded-xl shadow-sm max-w-md w-full text-center space-y-4">
                <Icon className={`w-10 h-10 mx-auto ${ok ? 'text-success' : 'text-destructive'}`} />
                <h2 className="text-2xl font-bold text-foreground">{title}</h2>
                <p className="text-muted-foreground">{text}</p>
            </div>
        </div>
    )
}

export default async function SignContractPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params

    // Only the columns the page shows; the browser never sees the service key or the other contract data.
    let contract: { status: string; documento_corpo: string | null } | null = null
    if (UUID_RE.test(id)) {
        const { data, error } = await createAdminClient().from('contratos').select('status, documento_corpo').eq('id', id).maybeSingle()
        if (error) logger.error('[CONTRACT] public page read failed', { contractId: id, code: error.code })
        contract = data
    }

    if (contract?.status === 'assinado') {
        return <Message ok title="Already signed" text="This agreement has already been signed. Thank you!" />
    }
    if (!contract || !['pendente', 'enviado'].includes(contract.status)) {
        return <Message ok={false} title="Unavailable" text="Contract not found or unavailable." />
    }
    return <SignForm id={id} body={contract.documento_corpo ?? ''} />
}
