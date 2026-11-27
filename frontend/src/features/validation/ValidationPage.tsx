import { useEffect, useState } from 'react'
import { commandMission, errorMessage, getMission, listMissions, runValidationBenchmark } from '../../api/client'
import { usePolling } from '../logs/usePolling'
import type { Mission } from '../../types/astra'

export function ValidationPage({ selected, onSelect }: { selected?: Mission; onSelect: (mission: Mission) => void }) {
  const [missions, setMissions] = useState<Mission[]>([])
  const [current, setCurrent] = useState<Mission | undefined>(selected)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [benchmark, setBenchmark] = useState<Record<string, unknown>>()
  const listing = usePolling('missions', listMissions)
  useEffect(() => { if (listing.data) setMissions(listing.data) }, [listing.data])
  useEffect(() => setCurrent(selected), [selected])
  const validation = usePolling(current?.id, () => getMission(current!.id), 700, !busy)
  useEffect(() => { if (validation.data) { setCurrent(validation.data); onSelect(validation.data) } }, [validation.data, onSelect])

  async function validate() {
    if (!current || busy) return
    setBusy(true); setError('')
    try {
      const mission = await commandMission(current.id, 'validate')
      setCurrent(mission)
      onSelect(mission)
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  async function benchmarkValidation() {
    setBusy(true); setError('')
    try { setBenchmark(await runValidationBenchmark()) } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  const rules = current?.validationSummary?.split('\n').filter((rule) => rule.trim()) ?? []
  return (
    <div className="grid">
      <section className="panel span-4 stack">
        <h2>Validation</h2>
        {(error || listing.error || validation.error) && <p role="alert">{error || listing.error || validation.error}</p>}
        {(listing.loading || busy || current?.status === 'VALIDATING') && <p role="status">{current?.status === 'VALIDATING' ? 'Validating mission...' : busy ? 'Processing...' : 'Loading missions...'}</p>}
        <select aria-label="Mission" disabled={busy} value={current?.id ?? ''} onChange={(e) => {
          const mission = missions.find((m) => m.id === Number(e.target.value))
          setCurrent(mission)
          if (mission) onSelect(mission)
        }}>
          <option value="">Select mission</option>
          {missions.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <button className="primary" disabled={busy || !current || !['CREATED', 'VALIDATED', 'COMPLETED', 'FAILURE', 'STOPPED'].includes(current.status)} onClick={validate}>Validate Mission</button>
        <button disabled={busy} onClick={benchmarkValidation}>Run Validation Benchmark</button>
        {benchmark && <table className="table"><tbody>{Object.entries(benchmark).map(([key, value]) => <tr key={key}><th>{key}</th><td>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</td></tr>)}</tbody></table>}
      </section>
      <section className="panel span-8">
        <h2>{current?.name ?? 'No mission selected'}</h2>
        <div className="validation-readout">
          <div><span>Overall</span><strong className={`status-${current?.validationResult}`}>{current?.validationResult ?? 'Not run'}</strong></div>
          <div><span>MVL</span><strong>{current?.validationLatencyMs != null ? `${current.validationLatencyMs} ms` : 'not measured'}</strong></div>
          <div><span>Distance</span><strong>{current?.estimatedDistance?.toFixed(2) ?? 0} km</strong></div>
          <div><span>Battery Reserve</span><strong>{current?.estimatedBatteryReserve?.toFixed(1) ?? 0}%</strong></div>
        </div>
        <p>Battery use: {current?.estimatedBatteryUsage?.toFixed(1) ?? 0}%</p>
        <table className="table"><tbody>{rules.map((r) => {
          const outcome = r.includes('REJECT') ? 'REJECT' : r.includes('WARNING') ? 'WARNING' : 'PASS'
          return <tr key={r}><td className={`status-${outcome}`}>{outcome}</td><td>{r}</td></tr>
        })}</tbody></table>
      </section>
    </div>
  )
}
