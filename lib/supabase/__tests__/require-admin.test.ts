jest.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [], set: () => {} }),
}))

const getUser = jest.fn()
const single = jest.fn()
const from = jest.fn(() => ({ select: () => ({ eq: () => ({ single }) }) }))

jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser }, from }),
}))

import { requireAdmin } from '../server'

describe('requireAdmin', () => {
  beforeEach(() => {
    getUser.mockReset()
    single.mockReset()
    from.mockClear()
  })

  it('retorna null sem sessão', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect(await requireAdmin()).toBeNull()
    expect(from).not.toHaveBeenCalled()
  })

  it('retorna null para o papel staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    single.mockResolvedValue({ data: { role: 'staff' }, error: null })
    expect(await requireAdmin()).toBeNull()
  })

  it('retorna null quando a leitura do perfil falha', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    single.mockResolvedValue({ data: null, error: { message: 'boom' } })
    expect(await requireAdmin()).toBeNull()
  })

  it('retorna usuário e client para o papel admin', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    single.mockResolvedValue({ data: { role: 'admin' }, error: null })
    const result = await requireAdmin()
    expect(result?.user.id).toBe('u1')
    expect(result?.supabase).toBeDefined()
    expect(from).toHaveBeenCalledWith('user_profiles')
  })
})
