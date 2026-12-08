import { Button } from '@/components/ui/button'

export function SettingsLoadError({ message, retryLabel, onRetry }: { message: string; retryLabel: string; onRetry: () => void }) {
    return (
        <div className="flex flex-col items-center justify-center gap-4 min-h-[400px] text-center">
            <p className="text-sm text-muted-foreground">{message}</p>
            <Button onClick={onRetry} variant="outline">{retryLabel}</Button>
        </div>
    )
}
