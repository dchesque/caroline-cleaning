import { useState, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { SendHorizontal } from 'lucide-react'
import { useBusinessSettings } from '@/lib/context/business-settings-context'

interface ChatInputProps {
    onSend: (message: string) => void
    isLoading: boolean
}

export function ChatInput({ onSend, isLoading }: ChatInputProps) {
    const { ai_name: assistantName } = useBusinessSettings()
    const [input, setInput] = useState('')
    const textareaRef = useRef<HTMLTextAreaElement>(null)

    const handleSubmit = (e?: React.FormEvent) => {
        e?.preventDefault()
        if (!input.trim() || isLoading) return
        onSend(input)
        setInput('')
        // Reset height?
    }

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            handleSubmit()
        }
    }

    return (
        <div className="p-4 bg-white border-t border-pampas rounded-b-xl">
            <form onSubmit={handleSubmit} className="relative flex items-end gap-2">
                <textarea
                    ref={textareaRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Type a message..."
                    aria-label="Message"
                    autoFocus // the textarea only exists while the chat is open
                    className="flex-1 min-h-[44px] max-h-32 w-full rounded-md border border-input bg-transparent px-3 py-3 text-base shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brandy-rose-400 disabled:cursor-not-allowed disabled:opacity-50 resize-none overflow-y-auto"
                    rows={1}
                    maxLength={2000}
                />
                <Button
                    type="submit"
                    aria-label="Send message"
                    size="icon"
                    disabled={!input.trim() || isLoading}
                    className="h-11 w-11 shrink-0 bg-brandy-rose-500 hover:bg-brandy-rose-600 text-white rounded-md transition-all"
                >
                    <SendHorizontal className="w-5 h-5" />
                </Button>
            </form>
            <div className="text-center mt-2">
                <p className="text-[10px] text-muted-foreground">
                    Powered by AI{assistantName && ` · ${assistantName} can make mistakes.`}
                </p>
            </div>
        </div>
    )
}
