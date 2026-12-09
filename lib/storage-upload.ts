// Helpers for admin image uploads: unique file names and safe removal of replaced files.

const EXT_BY_MIME: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
}

/**
 * Extension for an uploaded file, taken from its MIME type (never from the file name). null = not allowed.
 * SVG only when asked (it can carry script): the company logo, whose hint promises SVG.
 */
export function imageExtFromMime(mime: string, opts: { svg?: boolean } = {}): string | null {
    if (opts.svg && mime === 'image/svg+xml') return 'svg'
    return EXT_BY_MIME[mime] ?? null
}

/**
 * Uploaded-in-this-edit files that may be removed right now. Nothing while a save is in flight (it is about to
 * reference them), and never a URL that is being saved (`keep`).
 */
export function pendingToRemove(pending: Array<string | null | undefined>, keep: Array<string | null | undefined>, saving: boolean): string[] {
    if (saving) return []
    return pending.filter((u): u is string => !!u && !keep.includes(u))
}

/**
 * Object path inside `bucket` for a public URL of THIS project's storage; null for anything else
 * (other bucket, external URL, static file, empty value, query string or fragment, "..").
 */
export function storagePathFromPublicUrl(url: string | null | undefined, bucket: string, supabaseUrl: string | undefined): string | null {
    if (!url || !supabaseUrl) return null
    const prefix = `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/${bucket}/`
    if (!url.startsWith(prefix)) return null
    const path = url.slice(prefix.length)
    if (!path || /[?#%]/.test(path) || path.split('/').some(seg => seg === '' || seg === '..')) return null
    return path
}

type StorageClient = {
    storage: { from: (bucket: string) => { remove: (paths: string[]) => PromiseLike<{ error: unknown }> } }
}

/** Removes the one file a public URL points to. Never throws: an orphan file is harmless, a failed save is not. */
export async function removeStoredImage(client: StorageClient, bucket: string, url: string | null | undefined): Promise<void> {
    const path = storagePathFromPublicUrl(url, bucket, process.env.NEXT_PUBLIC_SUPABASE_URL)
    if (!path) return
    try {
        const { error } = await client.storage.from(bucket).remove([path])
        if (error) console.error('Could not remove old image', bucket, path, error)
    } catch (error) {
        console.error('Could not remove old image', bucket, path, error)
    }
}
