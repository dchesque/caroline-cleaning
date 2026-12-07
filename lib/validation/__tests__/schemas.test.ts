import { TrackingEventSchema, LeadContextSchema, ContactRequestSchema, parseJson } from '../schemas'
import { defaultLeadContext, type LeadContext } from '@/types/lead-chat'

describe('TrackingEventSchema', () => {
    it('rejeita evento fora da lista', () => {
        expect(TrackingEventSchema.safeParse({ event_name: 'Purchase', event_id: 'x' }).success).toBe(false)
    })

    it('aceita evento da lista', () => {
        expect(TrackingEventSchema.safeParse({ event_name: 'Lead', event_id: 'x' }).success).toBe(true)
    })

    it('rejeita event_id com 101 caracteres', () => {
        expect(
            TrackingEventSchema.safeParse({ event_name: 'Lead', event_id: 'x'.repeat(101) }).success,
        ).toBe(false)
    })

    it('aceita o payload completo enviado pelo cliente e ignora chaves desconhecidas', () => {
        const r = TrackingEventSchema.safeParse({
            event_name: 'Schedule',
            event_id: 'schedule_1',
            event_time: 1700000000,
            event_source_url: 'https://example.com/',
            action_source: 'website',
            user_data: { phone: '123' },
            custom_data: { value: 10, currency: 'USD' },
            extra: 'x',
        })
        expect(r.success).toBe(true)
        expect(r.success && 'extra' in r.data).toBe(false)
    })

    it('parseJson recusa corpo acima do limite com 413', async () => {
        const body = JSON.stringify({ event_name: 'Lead', event_id: 'x', custom_data: { a: 'y'.repeat(11_000) } })
        const req = new Request('http://localhost/api/tracking/event', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
        })
        const r = await parseJson(req, TrackingEventSchema, 10_000)
        expect(r).toMatchObject({ ok: false, status: 413 })
    })
})

describe('LeadContextSchema', () => {
    it('não descarta nenhum campo do contexto completo', () => {
        const full: LeadContext = {
            ...defaultLeadContext(),
            name: 'Ana',
            zip: '29708',
            zipConfirmed: true,
            address: '1 Main St',
            attempts: { name: 1, phone: 2, zip: 0, address: 0 },
            zipRejectedCount: 1,
            offTopicCount: 2,
            askedClosingQuestion: true,
            postSaveInteractionCount: 3,
        }
        expect(LeadContextSchema.parse(full)).toEqual(full)
    })

    it('rejeita contador de tentativas fora do limite', () => {
        expect(LeadContextSchema.safeParse({ attempts: { name: 999 } }).success).toBe(false)
    })
})

describe('ContactRequestSchema', () => {
    it('normaliza o telefone para 10 dígitos', () => {
        expect(ContactRequestSchema.parse({ nome: 'Ana', telefone: '(803) 792-1351' }).telefone).toBe('8037921351')
    })

    it('rejeita telefone incompleto com mensagem em inglês', () => {
        const r = ContactRequestSchema.safeParse({ nome: 'Ana', telefone: '(803) 792-13' })
        expect(r.success).toBe(false)
        expect(r.error?.issues[0].message).toBe('Please enter a valid 10-digit phone number')
    })

    it.each(['+1 (803) 792-1351', '18037921351'])('tira o código do país de %s', (telefone) => {
        expect(ContactRequestSchema.parse({ nome: 'Ana', telefone }).telefone).toBe('8037921351')
    })

    it('rejeita telefone vazio e acima do tamanho máximo', () => {
        expect(ContactRequestSchema.safeParse({ nome: 'Ana', telefone: '' }).success).toBe(false)
        expect(ContactRequestSchema.safeParse({ nome: 'Ana', telefone: '8'.repeat(31) }).success).toBe(false)
    })
})
