'use client'

import { useBusinessSettings } from '@/lib/context/business-settings-context'
import {
    Accordion,
    AccordionContent,
    AccordionItem,
    AccordionTrigger,
} from "@/components/ui/accordion"

export function FAQ() {
    const settings = useBusinessSettings()
    const faqItems = Array.isArray(settings.faq_items) ? settings.faq_items : []
    const faqTitle = settings.faq_title || 'Frequently Asked Questions'
    const faqSubtitle = settings.faq_subtitle || 'Common questions about our cleaning services.'

    return (
        <section id="faq" className="py-12 md:py-16 bg-white">
            <div className="container max-w-3xl">
                <div className="text-center mb-10">
                    <h2 className="font-body text-3xl md:text-4xl text-foreground mb-4 font-bold">
                        {faqTitle}
                    </h2>
                    <p className="text-base text-muted-foreground">
                        {faqSubtitle}
                    </p>
                </div>

                <Accordion type="single" collapsible className="w-full">
                    {faqItems.map((faq, index) => (
                        <AccordionItem key={index} value={`item-${index}`} className="border-pampas">
                            <AccordionTrigger className="text-left text-base font-body text-foreground hover:text-brandy-rose-600 hover:no-underline py-4">
                                {faq.question}
                            </AccordionTrigger>
                            {/* forceMount: the answers are in the server HTML although every item starts closed */}
                            <AccordionContent forceMount className="text-base font-body text-muted-foreground pb-4">
                                {faq.answer}
                            </AccordionContent>
                        </AccordionItem>
                    ))}
                </Accordion>
            </div>
        </section>
    )
}
