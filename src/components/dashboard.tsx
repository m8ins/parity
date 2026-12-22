import { Plus } from 'lucide-react';
import Link from 'next/link';
import type { Meter, MeterData } from '@/lib/types';
import { ContractCard } from './contract-card';
import { Button } from './ui/button';

const setup = '/zaehler-hinzufuegen';

export function Dashboard({ meters, data, asOf }: { meters: Meter[]; data: Record<string, MeterData>; /** Today in Berlin; the server's own day differs around midnight. */ asOf?: string }) {
  return <main className="parity-page">
    <h1 className="sr-only">Übersicht</h1>
    {meters.length > 0 ? <>
      <div className="meter-grid">
        {meters.map(meter => <ContractCard key={meter.id} meter={meter} asOf={asOf}
          meterData={data[meter.id] ?? { contracts: [], ratesByContract: {}, readings: [] }} />)}
      </div>
      <div className="meter-add"><Link href={setup} className="back-link"><Plus aria-hidden="true" />Zähler hinzufügen</Link></div>
    </> : <div className="meter-empty">
      <div>
        <h2>Ersten Zähler hinzufügen</h2>
        <p>Nach zwei Ablesungen siehst du hier, ob dein Abschlag reicht.</p>
      </div>
      <Button asChild><Link href={setup}>Zähler hinzufügen</Link></Button>
    </div>}
  </main>;
}
