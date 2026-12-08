import { imageExtFromMime, pendingToRemove, storagePathFromPublicUrl } from '../storage-upload'

const BASE = 'https://abc.supabase.co'
const url = (bucket: string, path: string) => `${BASE}/storage/v1/object/public/${bucket}/${path}`

describe('storagePathFromPublicUrl', () => {
    it('returns the path for a URL of the same bucket', () => {
        expect(storagePathFromPublicUrl(url('before-after', 'id1/antes.jpg'), 'before-after', BASE)).toBe('id1/antes.jpg')
        expect(storagePathFromPublicUrl(url('company-assets', 'logos/logo-1.png'), 'company-assets', `${BASE}/`)).toBe('logos/logo-1.png')
    })
    it('returns null for another bucket', () => {
        expect(storagePathFromPublicUrl(url('company-assets', 'x.jpg'), 'before-after', BASE)).toBeNull()
    })
    it('returns null for another project or external URLs', () => {
        expect(storagePathFromPublicUrl('https://evil.com/storage/v1/object/public/before-after/x.jpg', 'before-after', BASE)).toBeNull()
    })
    it('returns null for static files and empty values', () => {
        expect(storagePathFromPublicUrl('/images/logo.png', 'company-assets', BASE)).toBeNull()
        expect(storagePathFromPublicUrl('', 'company-assets', BASE)).toBeNull()
        expect(storagePathFromPublicUrl(null, 'company-assets', BASE)).toBeNull()
        expect(storagePathFromPublicUrl(url('company-assets', 'x.jpg'), 'company-assets', undefined)).toBeNull()
    })
    it('returns null for query strings, fragments, folders and traversal', () => {
        expect(storagePathFromPublicUrl(url('before-after', 'id1/antes.jpg?t=1'), 'before-after', BASE)).toBeNull()
        expect(storagePathFromPublicUrl(url('before-after', 'id1/'), 'before-after', BASE)).toBeNull()
        expect(storagePathFromPublicUrl(url('before-after', ''), 'before-after', BASE)).toBeNull()
        expect(storagePathFromPublicUrl(url('before-after', '../other/x.jpg'), 'before-after', BASE)).toBeNull()
        expect(storagePathFromPublicUrl(url('before-after', 'id1/../other/x.jpg'), 'before-after', BASE)).toBeNull()
    })
    it('returns null for signed URLs and encoded characters', () => {
        expect(storagePathFromPublicUrl(`${BASE}/storage/v1/object/sign/before-after/id1/a.jpg`, 'before-after', BASE)).toBeNull()
        expect(storagePathFromPublicUrl(url('before-after', 'id1/a%20b.jpg'), 'before-after', BASE)).toBeNull()
        expect(storagePathFromPublicUrl(url('before-after', 'id1%2Fa.jpg'), 'before-after', BASE)).toBeNull()
    })
})

describe('imageExtFromMime', () => {
    it('maps allowed types and rejects the rest', () => {
        expect(imageExtFromMime('image/jpeg')).toBe('jpg')
        expect(imageExtFromMime('image/png')).toBe('png')
        expect(imageExtFromMime('image/webp')).toBe('webp')
        expect(imageExtFromMime('text/html')).toBeNull()
        expect(imageExtFromMime('image/gif')).toBeNull()
    })
    it('allows SVG only when asked', () => {
        expect(imageExtFromMime('image/svg+xml')).toBeNull()
        expect(imageExtFromMime('image/svg+xml', { svg: true })).toBe('svg')
    })
})

describe('pendingToRemove', () => {
    it('removes nothing while a save is in flight', () => {
        expect(pendingToRemove(['u1', 'u2'], [], true)).toEqual([])
    })
    it('removes the pending files after a failed save or a cancel', () => {
        expect(pendingToRemove(['u1', 'u2'], [], false)).toEqual(['u1', 'u2'])
    })
    it('removes nothing of what was saved', () => {
        expect(pendingToRemove(['u1'], ['u1'], false)).toEqual([])
        expect(pendingToRemove([], [], false)).toEqual([])
    })
    it('a second pick removes only the previous pending file', () => {
        expect(pendingToRemove(['old-pick'], ['new-pick'], false)).toEqual(['old-pick'])
        expect(pendingToRemove(['', undefined], ['new-pick'], false)).toEqual([])
    })
})
