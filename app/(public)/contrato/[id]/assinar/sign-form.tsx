'use client'

import { useState } from 'react'
import { SignaturePad } from '@/components/SignaturePad'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { CheckCircle, Loader2, AlertCircle } from 'lucide-react'
import { signContract } from './actions'

const ERRORS = {
    invalid: 'The signature could not be read. Please clear it and sign again.',
    unavailable: 'This contract is no longer available for signing.',
    already_signed: 'This contract has already been signed.',
} as const

export function SignForm({ id, body }: { id: string; body: string }) {
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')
    const [done, setDone] = useState(false)
    const [pendingSignature, setPendingSignature] = useState<string | null>(null)

    const handleConfirm = async () => {
        if (!pendingSignature) return
        setSaving(true)
        setError('')
        try {
            const result = await signContract(id, pendingSignature)
            if (result.ok) setDone(true)
            else setError(ERRORS[result.error])
        } catch {
            setError('Failed to save the signature. Please try again.')
        } finally {
            setSaving(false)
        }
    }

    if (done) {
        return (
            <div className="flex flex-col items-center justify-center min-h-screen p-6 bg-pampas">
                <div className="bg-white p-8 rounded-xl shadow-sm max-w-md w-full text-center space-y-4">
                    <div className="w-16 h-16 bg-success/10 text-success rounded-full flex items-center justify-center mx-auto mb-4">
                        <CheckCircle className="w-8 h-8" />
                    </div>
                    <h2 className="text-2xl font-bold text-foreground">Signature complete!</h2>
                    <p className="text-muted-foreground">Your agreement was signed successfully. Thank you!</p>
                </div>
            </div>
        )
    }

    return (
        <div className="min-h-screen bg-gray-50 flex flex-col pt-8 pb-16 px-4 md:px-8">
            <div className="max-w-4xl w-full mx-auto space-y-6">
                <div className="text-center space-y-2 mb-8">
                    <h1 className="text-3xl md:text-4xl font-heading text-brandy-rose-800">Service Agreement</h1>
                    <p className="text-muted-foreground">Please review the agreement and sign below.</p>
                </div>

                <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 md:p-10 space-y-8">
                    <div className="space-y-4">
                        <h2 className="text-xl font-bold border-b pb-2">Terms and Conditions</h2>
                        <div className="bg-gray-50 p-6 rounded-lg text-sm text-gray-700 font-mono whitespace-pre-wrap max-h-[500px] overflow-y-auto border">
                            {body || 'This agreement has no content.'}
                        </div>
                    </div>

                    <div className="space-y-4 pt-4 border-t">
                        <div>
                            <h2 className="text-xl font-bold">Customer signature</h2>
                            <p className="text-sm text-muted-foreground">
                                Use your finger or mouse to sign in the dotted area below.
                            </p>
                        </div>

                        {error && (
                            <Alert variant="destructive">
                                <AlertCircle className="h-4 w-4" />
                                <AlertTitle>Error</AlertTitle>
                                <AlertDescription>{error}</AlertDescription>
                            </Alert>
                        )}

                        <div className="max-w-xl mx-auto">
                            <SignaturePad disabled={saving} onSave={(sig) => setPendingSignature(sig)} onClear={() => setPendingSignature(null)} />
                        </div>

                        <div className="flex justify-center mt-6">
                            <Button
                                className="w-full max-w-xs h-12 text-lg bg-brandy-rose-600 hover:bg-brandy-rose-700 disabled:opacity-50"
                                onClick={handleConfirm}
                                disabled={saving || !pendingSignature}
                            >
                                {saving ? (
                                    <><Loader2 className="w-5 h-5 mr-2 animate-spin" /> Saving...</>
                                ) : pendingSignature ? (
                                    <><CheckCircle className="w-5 h-5 mr-2" /> Confirm signature</>
                                ) : (
                                    'Sign above to continue'
                                )}
                            </Button>
                        </div>
                        <p className="text-center text-xs text-muted-foreground mt-2">
                            Draw your signature above and tap &quot;Confirm signature&quot;.
                        </p>
                    </div>
                </div>
            </div>
        </div>
    )
}
