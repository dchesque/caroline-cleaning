import { imageExtFromMime, storagePathFromPublicUrl } from '../storage-upload'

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
    })
})

describe('imageExtFromMime', () => {
    it('maps allowed types and rejects the rest', () => {
        expect(imageExtFromMime('image/jpeg')).toBe('jpg')
        expect(imageExtFromMime('image/png')).toBe('png')
        expect(imageExtFromMime('image/webp')).toBe('webp')
        expect(imageExtFromMime('text/html')).toBeNull()
    })
})
