import { cn } from '@/lib/utils'
import type { ChatMessage } from '@/types/carol'

interface MessageBubbleProps {
    message: ChatMessage
}

export function MessageBubble({ message }: MessageBubbleProps) {
    const isUser = message.role === 'user'

    return (
        <div className={cn("flex w-full mb-4", isUser ? "justify-end" : "justify-start")}>
            <div
                className={cn(
                    "max-w-[80%] rounded-2xl px-4 py-3 text-sm shadow-sm",
                    isUser
                        ? "bg-brandy-rose-500 text-white rounded-tr-sm"
                        : "bg-pot-pourri text-foreground rounded-tl-sm"
                )}
            >
                <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
                <div className={cn(
                    "text-[10px] mt-1 text-right opacity-70",
                    isUser ? "text-white" : "text-muted-foreground"
                )}>
                    {message.timestamp ? new Date(message.timestamp).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}
                </div>
            </div>
        </div>
    )
}
