import { TrackingEventSchema, LeadContextSchema, ContactRequestSchema, ChatRequestSchema, parseJson, hasBearer } from '../schemas'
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

describe('hasBearer', () => {
    const req = (authorization?: string) => new Request('http://x', { headers: authorization ? { authorization } : {} })

    it('aceita só o cabeçalho exato', () => {
        expect(hasBearer(req('Bearer secret'), 'secret')).toBe(true)
        expect(hasBearer(req('Bearer secreT'), 'secret')).toBe(false)
        expect(hasBearer(req('secret'), 'secret')).toBe(false)
        expect(hasBearer(req(), 'secret')).toBe(false)
    })

    it('recusa tudo quando o segredo não está definido', () => {
        expect(hasBearer(req('Bearer '), undefined)).toBe(false)
        expect(hasBearer(req('Bearer '), '')).toBe(false)
    })

    it('recusa, sem lançar erro, cabeçalho com o mesmo número de letras e mais bytes', () => {
        expect(hasBearer(req('Bearer secr\u00e9t'), 'secret')).toBe(false)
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

    // leadId vai para chat_logs.cliente_id (UUID): texto livre faria a gravação do log falhar
    it('aceita leadId só como UUID', () => {
        expect(LeadContextSchema.safeParse({ leadId: 'x' }).success).toBe(false)
        expect(LeadContextSchema.safeParse({ leadId: '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f' }).success).toBe(true)
        expect(LeadContextSchema.safeParse({ leadId: null }).success).toBe(true)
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

describe('ChatRequestSchema: nothing Postgres JSONB refuses gets as far as the session', () => {
    const ok = (body: unknown) => ChatRequestSchema.safeParse(body).success

    it('a NUL in the message is refused', () => {
        expect(ok({ message: 'my code is 123456\u0000' })).toBe(false)
    })

    it.each(['\u0001', '\u0008', '\u000B', '\u000C', '\u001B', '\u001F', '\uD800', 'x\uDC00'])(
        'control character or unpaired surrogate %j in the message is refused', ch => {
            expect(ok({ message: `hello${ch}` })).toBe(false)
        })

    it('line breaks, tabs, accents and emoji in the message are fine', () => {
        expect(ok({ message: 'Hi!\nMy address:\r\n\t123 Main St — São Paulo 😀' })).toBe(true)
    })

    it.each(['fbc', 'fbp', 'userAgent', 'eventSourceUrl', 'referrer'])('a NUL or a line break in browserContext.%s is refused', field => {
        expect(ok({ message: 'hi', browserContext: { [field]: 'Mozilla\u0000' } })).toBe(false)
        expect(ok({ message: 'hi', browserContext: { [field]: 'Mozilla\n5.0' } })).toBe(false)
        expect(ok({ message: 'hi', browserContext: { [field]: 'Mozilla/5.0 (Windows NT 10.0)' } })).toBe(true)
    })

    it('a NUL in the session id is refused', () => {
        expect(ok({ message: 'hi', sessionId: 'abc\u0000' })).toBe(false)
        expect(ok({ message: 'hi', sessionId: 'abc_DEF-123' })).toBe(true)
    })

    it('the route answers it as any other bad shape: 400', async () => {
        const req = new Request('http://localhost/api/chat', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'hi\u0000' }),
        })
        expect(await parseJson(req, ChatRequestSchema)).toEqual({ ok: false, status: 400, error: 'Invalid request shape' })
    })
})
