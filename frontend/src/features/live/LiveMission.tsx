import { useEffect, useState } from 'react'
import { acknowledgeAlert, commandMission, errorMessage, getAlerts, getConnection, getLogs, getMission, getTelemetry, listMissions } from '../../api/client'
import { usePolling } from '../logs/usePolling'
import { MissionMap } from '../../components/MissionMap'
import type { Mission } from '../../types/astra'

export function LiveMission({ selected, onSelect }: { selected?: Mission; onSelect: (mission: Mission) => void }) {
  const [missions, setMissions] = useState<Mission[]>([])
  const [current, setCurrent] = useState<Mission | undefined>(selected)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const listing = usePolling('missions', listMissions, 5000)
  useEffect(() => { if (listing.data) setMissions(listing.data) }, [listing.data])
  useEffect(() => setCurrent(selected), [selected])
  const snapshot = usePolling(current?.id, async () => {
    const id = current!.id
    const [mission, telemetry, alerts, logs, connection] = await Promise.all([getMission(id), getTelemetry(id), getAlerts(id), getLogs(id), getConnection(id)])
    return { mission, telemetry, alerts, logs, connection }
  }, 1000, !busy)
  useEffect(() => {
    if (snapshot.data) { setCurrent(snapshot.data.mission); onSelect(snapshot.data.mission) }
  }, [snapshot.data, onSelect])

  async function run(command: string) {
    if (!current || busy) return
    setBusy(true); setError('')
    try {
      const mission = await commandMission(current.id, command)
      setCurrent(mission)
      onSelect(mission)
    } catch (e) { setError(errorMessage(e)) } finally {
      setBusy(false)
    }
  }

  const latest = snapshot.data?.telemetry.at(-1)
  const active = current?.status === 'EXECUTING' || current?.status === 'PAUSED'
  const external = current?.vehicleId.startsWith('ArduPilot-')
  const disconnected = ['DEGRADED', 'LOST'].includes(snapshot.data?.connection.status ?? '')
  async function ack(id: number) {
    setBusy(true); setError('')
    try { await acknowledgeAlert(id); snapshot.refresh() } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  return (
    <div className="grid">
      <section className="panel span-8">
        <h2>Live Mission</h2>
        <MissionMap waypoints={current?.waypoints ?? []} telemetry={latest} trail={snapshot.data?.telemetry} />
      </section>
      <section className="panel span-4 stack">
        {(error || snapshot.error || listing.error) && <p role="alert">{error || snapshot.error || listing.error}</p>}
        {(snapshot.loading || listing.loading || busy) && <p role="status">{busy ? 'Sending command...' : 'Loading mission...'}</p>}
        <select aria-label="Mission" disabled={busy} value={current?.id ?? ''} onChange={(e) => {
          const mission = missions.find((m) => m.id === Number(e.target.value))
          setCurrent(mission)
          if (mission) onSelect(mission)
        }}>
          <option value="">Select mission</option>
          {missions.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.id === current?.id ? current.status : m.status}</option>)}
        </select>
        <fieldset disabled={busy || snapshot.loading || Boolean(snapshot.error)} className="actions">
          <button className="primary" onClick={() => run('execute')} disabled={current?.status !== 'VALIDATED'}>Start Mission</button>
          <button disabled={disconnected || current?.status !== 'EXECUTING'} onClick={() => run('pause')}>Pause</button>
          <button disabled={disconnected || current?.status !== 'PAUSED'} onClick={() => run('resume')}>Resume</button>
          <button disabled={!active} className="danger" onClick={() => run('emergency-stop')}>{external ? 'Land and Stop' : 'Emergency Stop'}</button>
          {!external && <button disabled={!active || disconnected} onClick={() => run('simulate-low-battery')}>Simulate Low Battery</button>}
          {!external && <button disabled={!active || disconnected} onClick={() => run('simulate-connection-loss')}>Simulate Connection Loss</button>}
          <button disabled={!current || current.status === 'VALIDATING' || Boolean(external && (active || snapshot.data?.connection.status === 'LANDING'))} onClick={() => run('reset')}>Reset Simulation</button>
        </fieldset>
        <p>Connection: {snapshot.data?.connection.status ?? 'Unknown'}</p>
        <p>Adapter: {snapshot.data?.connection.adapter ?? '--'}</p>
        <div className="telemetry-grid">
          <div className="telemetry-cell"><span>Status</span><strong>{current?.status ?? 'No mission'}</strong></div>
          <div className="telemetry-cell"><span>Battery</span><strong>{latest ? latest.battery >= 0 ? `${latest.battery.toFixed(1)}%` : 'Unavailable' : 'No telemetry'}</strong></div>
          <div className="telemetry-cell"><span>Altitude</span><strong>{latest ? `${latest.altitude.toFixed(1)}m` : 'No telemetry'}</strong></div>
          <div className="telemetry-cell"><span>Progress</span><strong>{latest ? `${latest.progress.toFixed(0)}%` : '0%'}</strong></div>
        </div>
        <div className="progress-track"><div className="progress-fill" style={{ width: `${latest?.progress ?? 0}%` }} /></div>
        <p>GPS: {latest ? `${latest.latitude.toFixed(5)}, ${latest.longitude.toFixed(5)}` : 'No telemetry'}</p>
        <p>Latest telemetry: {latest?.timestamp ?? 'none'}</p>
        <p>Elapsed: {current?.executionStartedAt ? `${Math.max(0, Math.floor((Date.parse(current.executionCompletedAt ?? latest?.timestamp ?? current.executionStartedAt) - Date.parse(current.executionStartedAt)) / 1000))} s` : '--'} / Packets: {snapshot.data?.telemetry.length ?? 0}</p>
      </section>
      <section className="panel span-6"><h3>Alerts</h3>{snapshot.data?.alerts.map((a) => <p key={a.id} className={`severity-${a.severity}`}>{a.severity} {a.type}: {a.message} <button disabled={busy || a.acknowledged} onClick={() => ack(a.id)}>{a.acknowledged ? 'Acknowledged' : 'Acknowledge'}</button></p>)}{snapshot.data?.alerts.length === 0 && <p>No alerts.</p>}</section>
      <section className="panel span-6"><h3>Mission Log</h3>{snapshot.data?.logs.map((l) => <p key={l.id}>{l.eventType}: {l.message}</p>)}{snapshot.data?.logs.length === 0 && <p>No events.</p>}</section>
    </div>
  )
}
