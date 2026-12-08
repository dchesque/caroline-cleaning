/** Which members must be inserted and which deleted to go from `before` to `after` (no duplicates). */
export function diffMembers(before: string[], after: string[]): { toAdd: string[]; toRemove: string[] } {
    const was = new Set(before)
    const now = new Set(after)
    return {
        toAdd: [...now].filter(id => !was.has(id)),
        toRemove: [...was].filter(id => !now.has(id)),
    }
}
