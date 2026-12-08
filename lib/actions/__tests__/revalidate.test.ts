const mockRequireAdmin = jest.fn()
jest.mock('@/lib/supabase/server', () => ({ requireAdmin: () => mockRequireAdmin() }))
jest.mock('next/cache', () => ({ revalidateTag: jest.fn(), revalidatePath: jest.fn() }))

import { revalidatePath, revalidateTag } from 'next/cache'
import { revalidateLandingPage } from '../revalidate'

describe('revalidateLandingPage', () => {
    beforeEach(() => jest.clearAllMocks())

    it('does nothing for a caller who is not an admin', async () => {
        mockRequireAdmin.mockResolvedValue(null)
        await revalidateLandingPage()
        expect(revalidateTag).not.toHaveBeenCalled()
        expect(revalidatePath).not.toHaveBeenCalled()
    })

    it('drops the public cache for an admin', async () => {
        mockRequireAdmin.mockResolvedValue({ user: {}, supabase: {} })
        await revalidateLandingPage()
        expect(revalidateTag).toHaveBeenCalledWith('public-config')
        expect(revalidatePath).toHaveBeenCalledWith('/', 'layout')
    })
})
