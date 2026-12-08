'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { MessageSquare, MessageCircle, Menu, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useBusinessSettings } from '@/lib/context/business-settings-context'
import { useTracking } from '@/components/tracking/tracking-provider'
import { contactHref } from '@/lib/formatters'
import { WhatsAppIcon } from '@/components/ui/whatsapp-icon'

/** Normalize to E.164-ish digits for wa.me (US default: prepend 1). */
function toWaNumber(phone: string | undefined | null): string {
    const digits = String(phone ?? '').replace(/\D/g, '')
    if (!digits) return ''
    return digits.startsWith('1') ? digits : `1${digits}`
}

// Ids exist in components/landing (services, how-it-works, about, testimonials, faq).
const NAV_ITEMS = [
    ['services', 'Services'],
    ['how-it-works', 'How it Works'],
    ['about', 'About'],
    ['testimonials', 'Reviews'],
    ['faq', 'FAQ'],
] as const

export function Header() {
    const isHome = usePathname() === '/'
    const settings = useBusinessSettings()
    const { trackEvent } = useTracking()
    const [isScrolled, setIsScrolled] = useState(false)
    const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)

    useEffect(() => {
        const handleScroll = () => {
            setIsScrolled(window.scrollY > 10)
        }
        window.addEventListener('scroll', handleScroll)
        return () => window.removeEventListener('scroll', handleScroll)
    }, [])

    const scrollToSection = (id: string) => {
        const element = document.getElementById(id)
        if (element) {
            element.scrollIntoView({ behavior: 'smooth' })
        }
        setIsMobileMenuOpen(false)
    }

    const navItem = (id: string, label: string, className: string) =>
        isHome ? (
            <button key={id} onClick={() => scrollToSection(id)} className={className}>{label}</button>
        ) : (
            <Link key={id} href={`/#${id}`} onClick={() => setIsMobileMenuOpen(false)} className={className}>{label}</Link>
        )

    const sms = contactHref('sms', settings.business_phone)
    const smsLabel = (
        <>
            <MessageSquare className="w-4 h-4 text-brandy-rose-500" />
            {settings.business_phone_display}
        </>
    )

    return (
        <header
            className={cn(
                'sticky top-0 left-0 right-0 z-50 transition-all duration-300',
                isScrolled
                    ? 'bg-white/95 backdrop-blur-sm shadow-sm'
                    : 'bg-transparent'
            )}
        >
            <div className="container">
                <div className="flex items-center justify-between h-16 md:h-20">
                    {/* Desktop Logo */}
                    <Link href="/" className="hidden lg:flex items-center gap-2">
                        {settings.business_logo ? (
                            // eslint-disable-next-line @next/next/no-img-element -- logo URL is set in admin, host and intrinsic size unknown
                            <img
                                src={settings.business_logo}
                                alt={settings.business_name}
                                className="h-8 w-auto object-contain"
                            />
                        ) : (
                            <span className="font-heading text-xl md:text-2xl font-semibold text-brandy-rose-600">
                                {settings.business_name}
                            </span>
                        )}
                        {/* <span className="hidden sm:inline font-heading text-xl md:text-2xl text-foreground">
                            Premium Cleaning
                        </span> */}
                    </Link>

                    {/* Mobile Logo */}
                    <Link href="/" className="lg:hidden flex items-center gap-2" onClick={() => setIsMobileMenuOpen(false)}>
                        {settings.business_logo ? (
                            // eslint-disable-next-line @next/next/no-img-element -- logo URL is set in admin, host and intrinsic size unknown
                            <img
                                src={settings.business_logo}
                                alt={settings.business_name}
                                className="h-8 w-auto object-contain"
                            />
                        ) : (
                            <span className="font-heading text-xl font-semibold text-brandy-rose-600">
                                {settings.business_name}
                            </span>
                        )}
                    </Link>

                    {/* Desktop Navigation */}
                    <nav className="hidden lg:flex items-center gap-8">
                        {NAV_ITEMS.map(([id, label]) => navItem(id, label, 'text-sm font-medium text-muted-foreground hover:text-foreground transition-colors'))}
                    </nav>

                    {/* Desktop Actions */}
                    <div className="hidden lg:flex items-center gap-6">
                        <div className="flex items-center gap-3 text-sm font-medium text-muted-foreground">
                            {sms ? (
                                <a
                                    href={sms}
                                    onClick={() => trackEvent('ClickToCall', { content_name: 'Header SMS' })}
                                    className="flex items-center gap-2 hover:text-brandy-rose-600 transition-colors"
                                >
                                    {smsLabel}
                                </a>
                            ) : (
                                <span className="flex items-center gap-2">{smsLabel}</span>
                            )}
                            {/* Same check as the SMS link: no valid phone, no wa.me link */}
                            {sms && (
                                <a
                                    href={`https://wa.me/${toWaNumber(settings.business_phone)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={() => trackEvent('ClickToWhatsApp', { content_name: 'Header WhatsApp' })}
                                    aria-label="WhatsApp"
                                    title="WhatsApp"
                                    className="flex items-center hover:opacity-80 transition-opacity"
                                    style={{ color: '#25D366' }}
                                >
                                    <WhatsAppIcon className="w-5 h-5" />
                                </a>
                            )}
                        </div>
                        <Button
                            size="sm"
                            className="gap-2 bg-brandy-rose-500 hover:bg-brandy-rose-600 text-white"
                            onClick={() => {
                                window.dispatchEvent(new CustomEvent('open-chat'))
                            }}
                            data-fbignore="true"
                        >
                            <MessageCircle className="w-4 h-4" />
                            {settings.hero_cta_text}
                        </Button>
                    </div>

                    {/* Mobile Menu Button */}
                    <button
                        className="lg:hidden p-2 text-foreground"
                        aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
                        onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
                    >
                        {isMobileMenuOpen ? (
                            <X className="w-6 h-6" />
                        ) : (
                            <Menu className="w-6 h-6" />
                        )}
                    </button>
                </div>

                {/* Mobile Menu */}
                {isMobileMenuOpen && (
                    <div className="lg:hidden absolute top-16 left-0 right-0 bg-white border-b border-pampas shadow-lg animate-in slide-in-from-top-2 duration-200">
                        <nav className="container py-4 flex flex-col gap-4">
                            {NAV_ITEMS.map(([id, label]) => navItem(id, label, 'text-base font-medium text-left py-2 text-foreground border-b border-pampas/30'))}
                            <Button
                                className="gap-2 w-full bg-brandy-rose-500 hover:bg-brandy-rose-600 text-white mt-2"
                                onClick={() => {
                                    setIsMobileMenuOpen(false)
                                    window.dispatchEvent(new CustomEvent('open-chat'))
                                }}
                                data-fbignore="true"
                            >
                                <MessageCircle className="w-4 h-4" />
                                Chat with {settings.ai_name}
                            </Button>
                        </nav>
                    </div>
                )}
            </div>
        </header>
    )
}
