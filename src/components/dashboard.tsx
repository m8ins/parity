"use client"

import { useState, useCallback, useEffect } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Meter, MeterData } from "@/lib/types"
import { loadMeterData } from "@/lib/contracts"
import { ContractForm } from "./contract-form"
import { ContractCard } from "./contract-card"
import { Button } from "@/components/ui/button"
import { Plus } from "lucide-react"
import type { User } from "@supabase/supabase-js"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog"

export function Dashboard({
    user,
    initialMeters,
    initialData,
    asOf
}: {
    user: User
    initialMeters: Meter[]
    initialData: Record<string, MeterData>
    asOf?: string
}) {
    const router = useRouter()
    const [meters, setMeters] = useState<Meter[]>(initialMeters)
    const [data, setData] = useState<Record<string, MeterData>>(initialData)
    useEffect(() => { setMeters(initialMeters); setData(initialData) }, [initialMeters, initialData])
    const [overviewLoadError, setOverviewLoadError] = useState(false)
    const [isFormExpanded, setIsFormExpanded] = useState(false)

    const [setupDirty, setSetupDirty] = useState(false)
    const [setupPending, setSetupPending] = useState(false)
    const [setupUnconfirmed, setSetupUnconfirmed] = useState(false)
    const [discardOpen, setDiscardOpen] = useState(false)
    const protectSetup = useCallback((dirty: boolean, pending: boolean, unconfirmed: boolean) => {
        setSetupDirty(dirty)
        setSetupPending(pending)
        setSetupUnconfirmed(unconfirmed)
    }, [])
    const closeSetup = () => {
        if (setupPending) return
        if (setupDirty) setDiscardOpen(true)
        else setIsFormExpanded(false)
    }

    const supabase = createClient()

    const fetchData = async () => {
        try {
            const { data: metersData, error: metersError } = await supabase
                .from('meters')
                .select('*')
                .order('created_at', { ascending: true })
            if (metersError || !metersData) throw metersError || new Error('Keine Übersicht erhalten')
            const newData: Record<string, MeterData> = {}
            for (const meter of metersData) {
                newData[meter.id] = await loadMeterData(supabase, meter.id)
            }
            setMeters(metersData as Meter[])
            setData(newData)
            setOverviewLoadError(false)
        } catch {
            setOverviewLoadError(true)
        }
    }

    return (
        <main className="parity-page">
            <h1 className="sr-only">Übersicht</h1>
            {overviewLoadError && <div className="parity-form" role="alert">
                <p>Die Übersicht konnte nicht geladen werden. Bereits gespeicherte Zähler bleiben erhalten. Lade die Übersicht erneut, bevor du einen weiteren Zähler einrichtest.</p>
                <Button type="button" variant="outline" onClick={fetchData}>Übersicht neu laden</Button>
            </div>}
            {meters.length > 0 && <div className="meter-grid">
                {meters.map(meter => <ContractCard key={meter.id} meter={meter} asOf={asOf}
                    meterData={data[meter.id] ?? { contracts: [], ratesByContract: {}, readings: [] }} />)}
            </div>}
            {!overviewLoadError && <div className={meters.length ? "meter-add" : "meter-empty"}>
                {meters.length === 0 && <div>
                    <h2>Ersten Zähler hinzufügen</h2>
                    <p>Nach zwei Ablesungen siehst du hier, ob dein Abschlag reicht.</p>
                </div>}
                <Dialog open={isFormExpanded} onOpenChange={open => open ? setIsFormExpanded(true) : closeSetup()}>
                    <DialogTrigger asChild>
                        {meters.length === 0 ? <Button type="button">Zähler hinzufügen</Button>
                            : <button type="button" className="back-link"><Plus aria-hidden="true" />Zähler hinzufügen</button>}
                    </DialogTrigger>
                    <DialogContent className="meter-setup-dialog" showCloseButton={!setupPending} onEscapeKeyDown={event => { event.preventDefault(); closeSetup() }} onPointerDownOutside={event => { event.preventDefault(); closeSetup() }}>
                        <DialogHeader>
                            <DialogTitle>Zähler einrichten</DialogTitle>
                            <DialogDescription>Strom oder Gas mit Anfangsdaten in drei Schritten einrichten.</DialogDescription>
                        </DialogHeader>
                        <div className="py-4">
                            <ContractForm
                                user_id={user.id}
                                onProtectionChange={protectSetup}
                                onSuccess={() => {
                                    fetchData();
                                    setIsFormExpanded(false);
                                    router.refresh();
                                }}
                                onCancel={closeSetup}
                            />
                        </div>
                    </DialogContent>
                </Dialog>
            </div>}
            <Dialog open={discardOpen} onOpenChange={setDiscardOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>{setupUnconfirmed ? 'Später weiterprüfen?' : 'Eingaben verwerfen?'}</DialogTitle>
                        <DialogDescription>{setupUnconfirmed
                            ? 'Wir wissen noch nicht, ob dein Zähler gespeichert wurde. Deine Angaben bleiben in diesem Browser erhalten. Öffne „Zähler hinzufügen“ erneut, um die Speicherung zu prüfen.'
                            : 'Deine bisherigen Eingaben gehen verloren. Es wurde noch kein Zähler angelegt.'}</DialogDescription>
                    </DialogHeader>
                    <div className="form-actions setup-actions">
                        <Button type="button" variant="outline" onClick={() => setDiscardOpen(false)}>{setupUnconfirmed ? 'Jetzt prüfen' : 'Weiter einrichten'}</Button>
                        <Button type="button" onClick={() => { setDiscardOpen(false); setIsFormExpanded(false); setSetupDirty(false) }}>{setupUnconfirmed ? 'Später prüfen' : 'Eingaben verwerfen'}</Button>
                    </div>
                </DialogContent>
            </Dialog>
        </main>
    )
}
