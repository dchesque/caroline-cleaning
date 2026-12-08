import { redirect } from 'next/navigation'

// The chat lives in the widget of the public layout, which follows CHAT_MODE and the admin switch.
// This address is kept for old links only.
export default function ChatPage() {
    redirect('/')
}
