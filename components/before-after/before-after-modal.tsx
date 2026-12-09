'use client'

import { useState, useEffect, useRef } from 'react'
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { Loader2, Upload } from 'lucide-react'
import { useAdminI18n } from '@/lib/admin-i18n/context'
import type { BeforeAfterItem } from '@/types/before-after'
import { imageExtFromMime, pendingToRemove, removeStoredImage } from '@/lib/storage-upload'

const BUCKET = 'before-after'

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_SIZE = 5 * 1024 * 1024 // 5 MB

interface BeforeAfterModalProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    item: BeforeAfterItem | null
    onSaved: () => void
}

export function BeforeAfterModal({
    open,
    onOpenChange,
    item,
    onSaved,
}: BeforeAfterModalProps) {
    const { t } = useAdminI18n()
    const ba = t('beforeAfter')

    const supabase = createClient()

    const [id, setId] = useState<string>('')
    const [titulo, setTitulo] = useState('')
    const [ordem, setOrdem] = useState<number>(0)
    const [ativo, setAtivo] = useState(true)
    const [imgAntes, setImgAntes] = useState('')
    const [imgDepois, setImgDepois] = useState('')
    const [tipoServico, setTipoServico] = useState('')
    const [cidade, setCidade] = useState('')
    const [uploadingAntes, setUploadingAntes] = useState(false)
    const [uploadingDepois, setUploadingDepois] = useState(false)
    const [saving, setSaving] = useState(false)

    const inputAntesRef = useRef<HTMLInputElement>(null)
    const inputDepoisRef = useRef<HTMLInputElement>(null)
    // files uploaded in this edit and not saved yet: removed on cancel, on a second pick, or when replaced
    const pendingRef = useRef<{ antes: string; depois: string }>({ antes: '', depois: '' })
    const savingRef = useRef(false) // a ref: the close check must not read stale state
    const uploadingRef = useRef(0) // uploads in flight; save and upload never run together
    const sessionRef = useRef(0) // changes on open/close: an upload that finishes in another session is discarded

    // Reset state on open/item change
    useEffect(() => {
        if (!open) return
        sessionRef.current++
        pendingRef.current = { antes: '', depois: '' }
        if (item) {
            setId(item.id)
            setTitulo(item.titulo)
            setOrdem(item.ordem)
            setAtivo(item.ativo)
            setImgAntes(item.imagem_antes)
            setImgDepois(item.imagem_depois)
            setTipoServico(item.tipo_servico ?? '')
            setCidade(item.cidade ?? '')
        } else {
            setId(
                typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                    ? crypto.randomUUID()
                    : `id_${Date.now()}_${Math.random().toString(36).slice(2, 15)}`
            )
            setTitulo('')
            setOrdem(0)
            setAtivo(true)
            setImgAntes('')
            setImgDepois('')
            setTipoServico('')
            setCidade('')
        }
    }, [open, item])

    function validateFile(file: File): boolean {
        if (!ALLOWED_TYPES.includes(file.type)) {
            toast.error(ba.invalidFileType)
            return false
        }
        if (file.size > MAX_SIZE) {
            toast.error(ba.fileTooLarge)
            return false
        }
        return true
    }

    async function handleUpload(kind: 'antes' | 'depois', file: File) {
        if (savingRef.current) return
        if (!validateFile(file)) return

        const ext = imageExtFromMime(file.type)
        if (!ext) {
            toast.error(ba.invalidFileType)
            return
        }
        // unique name: the file the public site shows is never overwritten before Save
        const path = `${id}/${kind}-${Date.now()}.${ext}`

        const session = sessionRef.current
        uploadingRef.current++
        if (kind === 'antes') setUploadingAntes(true); else setUploadingDepois(true)
        try {
            const { error: uploadError } = await supabase.storage
                .from('before-after')
                .upload(path, file, { upsert: false, contentType: file.type })

            if (uploadError) throw uploadError

            const {
                data: { publicUrl },
            } = supabase.storage.from('before-after').getPublicUrl(path)

            // the dialog closed while uploading: nobody will save this file
            if (session !== sessionRef.current) {
                await removeStoredImage(supabase, BUCKET, publicUrl)
                return
            }

            // a second pick in the same edit: the first upload will never be saved
            const previous = pendingRef.current[kind]
            pendingRef.current[kind] = publicUrl
            for (const url of pendingToRemove([previous], [publicUrl], savingRef.current)) {
                await removeStoredImage(supabase, BUCKET, url)
            }

            if (kind === 'antes') {
                setImgAntes(publicUrl)
            } else {
                setImgDepois(publicUrl)
            }
        } catch (err) {
            console.error('Upload error:', err)
            toast.error(ba.saveError)
        } finally {
            uploadingRef.current--
            if (kind === 'antes') setUploadingAntes(false); else setUploadingDepois(false)
        }
    }

    async function handleSave() {
        if (savingRef.current || uploadingRef.current > 0) return
        if (!titulo.trim() || !imgAntes || !imgDepois) {
            toast.error(ba.saveError)
            return
        }

        setSaving(true)
        savingRef.current = true
        try {
            const payload = {
                id,
                titulo: titulo.trim(),
                ordem,
                ativo,
                imagem_antes: imgAntes,
                imagem_depois: imgDepois,
                tipo_servico: tipoServico.trim() || null,
                cidade:        cidade.trim() || null,
            }

            const { error } = await supabase.from('before_after').upsert(payload)
            if (error) throw error

            // saved: the files this record pointed to before are no longer used
            const uploaded = pendingRef.current
            pendingRef.current = { antes: '', depois: '' }
            if (uploaded.antes && item?.imagem_antes !== imgAntes) await removeStoredImage(supabase, BUCKET, item?.imagem_antes)
            if (uploaded.depois && item?.imagem_depois !== imgDepois) await removeStoredImage(supabase, BUCKET, item?.imagem_depois)

            sessionRef.current++
            toast.success(ba.saveSuccess)
            onSaved()
            onOpenChange(false)
        } catch (err) {
            console.error('Save error:', err)
            toast.error(ba.saveError)
        } finally {
            savingRef.current = false
            setSaving(false)
        }
    }

    // closing without saving: drop what was uploaded in this edit. While a save is in flight the dialog cannot close.
    function handleOpenChange(next: boolean) {
        if (!next) {
            if (savingRef.current) return
            sessionRef.current++
            const { antes, depois } = pendingRef.current
            pendingRef.current = { antes: '', depois: '' }
            for (const url of pendingToRemove([antes, depois], [], false)) void removeStoredImage(supabase, BUCKET, url)
        }
        onOpenChange(next)
    }

    const inputClasses =
        'bg-white border-gray-200 shadow-sm focus:border-brandy-rose-400 focus:ring-brandy-rose-400'

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>
                        {item ? ba.editItem : ba.newItem}
                    </DialogTitle>
                </DialogHeader>

                <div className="space-y-6 py-2">
                    {/* Title */}
                    <div className="space-y-2">
                        <Label htmlFor="ba-titulo">{ba.fieldTitle} *</Label>
                        <Input
                            id="ba-titulo"
                            value={titulo}
                            onChange={(e) => setTitulo(e.target.value)}
                            maxLength={120}
                            className={inputClasses}
                        />
                    </div>

                    {/* Ordem + Ativo */}
                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <Label htmlFor="ba-ordem">{ba.fieldOrder}</Label>
                            <Input
                                id="ba-ordem"
                                type="number"
                                value={ordem}
                                onChange={(e) => setOrdem(Number(e.target.value))}
                                className={inputClasses}
                            />
                        </div>
                        <div className="space-y-2">
                            <Label>{ba.fieldActive}</Label>
                            <div className="flex items-center h-10">
                                <Switch
                                    checked={ativo}
                                    onCheckedChange={setAtivo}
                                />
                            </div>
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <Label htmlFor="ba-tipo-servico">Service type</Label>
                            <Input
                                id="ba-tipo-servico"
                                value={tipoServico}
                                onChange={(e) => setTipoServico(e.target.value)}
                                list="ba-service-types"
                                maxLength={60}
                                placeholder="Deep Clean"
                                className={inputClasses}
                            />
                            <datalist id="ba-service-types">
                                <option value="Deep Clean" />
                                <option value="Move-Out" />
                                <option value="Recurring" />
                                <option value="Post-Construction" />
                            </datalist>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="ba-cidade">City</Label>
                            <Input
                                id="ba-cidade"
                                value={cidade}
                                onChange={(e) => setCidade(e.target.value)}
                                maxLength={80}
                                placeholder="Fort Mill, SC"
                                className={inputClasses}
                            />
                        </div>
                    </div>

                    {/* Image hint */}
                    <p className="text-xs text-muted-foreground">{ba.imageHint}</p>

                    {/* Image slots */}
                    <div className="grid grid-cols-2 gap-6">
                        {/* Before */}
                        <div className="space-y-2">
                            <Label>{ba.fieldImageBefore}</Label>
                            <div className="relative w-full aspect-square rounded-lg border-2 border-dashed border-gray-200 bg-gray-50 flex items-center justify-center overflow-hidden group">
                                {imgAntes ? (
                                    // eslint-disable-next-line @next/next/no-img-element -- preview of a just-picked or stored image, host unknown
                                    <img
                                        src={imgAntes}
                                        alt="antes"
                                        className="w-full h-full object-cover"
                                    />
                                ) : (
                                    <div className="flex flex-col items-center gap-2 text-gray-400 text-xs">
                                        <Upload className="w-6 h-6" />
                                        <span>{ba.uploadBefore}</span>
                                    </div>
                                )}
                            </div>
                            <input
                                ref={inputAntesRef}
                                type="file"
                                className="hidden"
                                accept="image/jpeg,image/png,image/webp"
                                onChange={(e) => {
                                    const f = e.target.files?.[0]
                                    if (f) void handleUpload('antes', f)
                                }}
                            />
                            <Button
                                type="button"
                                variant="outline"
                                className="w-full gap-2 border-brandy-rose-200 hover:bg-brandy-rose-50 hover:text-brandy-rose-600"
                                onClick={() => inputAntesRef.current?.click()}
                                disabled={uploadingAntes || saving}
                            >
                                {uploadingAntes ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                    <Upload className="w-4 h-4" />
                                )}
                                {ba.uploadBefore}
                            </Button>
                        </div>

                        {/* After */}
                        <div className="space-y-2">
                            <Label>{ba.fieldImageAfter}</Label>
                            <div className="relative w-full aspect-square rounded-lg border-2 border-dashed border-gray-200 bg-gray-50 flex items-center justify-center overflow-hidden group">
                                {imgDepois ? (
                                    // eslint-disable-next-line @next/next/no-img-element -- preview of a just-picked or stored image, host unknown
                                    <img
                                        src={imgDepois}
                                        alt="depois"
                                        className="w-full h-full object-cover"
                                    />
                                ) : (
                                    <div className="flex flex-col items-center gap-2 text-gray-400 text-xs">
                                        <Upload className="w-6 h-6" />
                                        <span>{ba.uploadAfter}</span>
                                    </div>
                                )}
                            </div>
                            <input
                                ref={inputDepoisRef}
                                type="file"
                                className="hidden"
                                accept="image/jpeg,image/png,image/webp"
                                onChange={(e) => {
                                    const f = e.target.files?.[0]
                                    if (f) void handleUpload('depois', f)
                                }}
                            />
                            <Button
                                type="button"
                                variant="outline"
                                className="w-full gap-2 border-brandy-rose-200 hover:bg-brandy-rose-50 hover:text-brandy-rose-600"
                                onClick={() => inputDepoisRef.current?.click()}
                                disabled={uploadingDepois || saving}
                            >
                                {uploadingDepois ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                    <Upload className="w-4 h-4" />
                                )}
                                {ba.uploadAfter}
                            </Button>
                        </div>
                    </div>
                </div>

                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={() => handleOpenChange(false)}
                        disabled={saving}
                    >
                        {ba.cancelButton}
                    </Button>
                    <Button
                        onClick={handleSave}
                        disabled={saving || uploadingAntes || uploadingDepois}
                        className="bg-brandy-rose-500 hover:bg-brandy-rose-600"
                    >
                        {saving ? (
                            <Loader2 className="w-4 h-4 animate-spin mr-2" />
                        ) : null}
                        {ba.saveButton}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
