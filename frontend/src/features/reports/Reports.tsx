import { useState } from 'react'
import { errorMessage, getMetrics, getReport, listMissions } from '../../api/client'
import { usePolling } from '../logs/usePolling'
import type { Mission } from '../../types/astra'

export function Reports({ token }: { token: string }) {
  const [mission, setMission] = useState<Mission>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const listing = usePolling('missions', listMissions)
  const metrics = usePolling<Record<string, unknown>>('metrics', getMetrics, 5000)
  const selected = mission ?? listing.data?.[0]

  async function download() {
    if (!selected || busy) return
    setBusy(true); setError('')
    try {
    const blob = await getReport(selected.id, token)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `astra-mission-${selected.id}-report.pdf`
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  return (
    <div className="grid">
      <section className="panel span-6 stack">
        <h2>Reports</h2>
        {(error || listing.error) && <p role="alert">{error || listing.error}</p>}
        {listing.loading && <p role="status">Loading missions...</p>}
        {!listing.loading && listing.data?.length === 0 && <p>No missions available.</p>}
        <select aria-label="Mission" disabled={busy} value={selected?.id ?? ''} onChange={(e) => setMission(listing.data?.find((m) => m.id === Number(e.target.value)))}>
          {!selected && <option value="">Select mission</option>}
          {listing.data?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <button className="primary" disabled={!selected || busy} onClick={download}>{busy ? 'Downloading...' : 'Download Mission Report PDF'}</button>
      </section>
      <section className="panel span-6">
        <h2>System Metrics</h2>
        {metrics.error && <p role="alert">{metrics.error}</p>}
        {metrics.loading && <p role="status">Loading metrics...</p>}
        <button onClick={metrics.refresh}>Refresh Metrics</button>
        <table className="table"><tbody>{Object.entries(metrics.data ?? {}).map(([k, v]) => <tr key={k}><td>{k.replace(/([A-Z])/g, ' $1')}</td><td>{v == null ? 'Not measured' : typeof v === 'object' ? JSON.stringify(v) : k.toLowerCase().includes('rate') && typeof v === 'number' ? `${(v * 100).toFixed(1)}%` : String(v)}</td></tr>)}</tbody></table>
        <p className="metric">Receive, parse and capture rates cover this server process. Stored telemetry persists across restarts.</p>
      </section>
    </div>
  )
}
