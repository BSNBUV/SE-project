import { useEffect, useMemo, useState } from 'react'
import { getAlerts, getLogs, getTelemetry, listMissions } from '../../api/client'
import { usePolling } from '../logs/usePolling'
import { MissionMap } from '../../components/MissionMap'
import type { Mission } from '../../types/astra'

export function Replay() {
  const [mission, setMission] = useState<Mission>()
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const listing = usePolling('missions', listMissions)
  const recording = usePolling(mission?.id, async () => {
    const [telemetry, logs, alerts] = await Promise.all([getTelemetry(mission!.id), getLogs(mission!.id), getAlerts(mission!.id)])
    return { telemetry: [...telemetry].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)), logs, alerts }
  })
  const telemetry = useMemo(() => recording.data?.telemetry ?? [], [recording.data])
  useEffect(() => {
    if (!playing || telemetry.length < 2) return
    if (index >= telemetry.length - 1) return
    const delay = Math.max(1, Date.parse(telemetry[index + 1].timestamp) - Date.parse(telemetry[index].timestamp)) / speed
    const id = window.setTimeout(() => { setIndex((i) => i + 1); if (index + 1 === telemetry.length - 1) setPlaying(false) }, delay)
    return () => window.clearTimeout(id)
  }, [playing, telemetry, index, speed])
  const currentPoint = telemetry[index]
  return (
    <div className="grid">
      <section className="panel span-8">
        <h2>Replay</h2>
        <MissionMap waypoints={mission?.waypoints ?? []} telemetry={currentPoint} trail={telemetry.slice(0, index + 1)} />
      </section>
      <section className="panel span-4 stack replay-console">
        <div>
          <div className="eyebrow">Telemetry Playback</div>
          <h2>{mission?.name ?? 'Select a Mission'}</h2>
        </div>
        {(listing.error || recording.error) && <p role="alert">{listing.error || recording.error}</p>}
        {(listing.loading || recording.loading) && <p role="status">Loading recording...</p>}
        {mission && !recording.loading && !recording.error && !telemetry.length && <p>No telemetry recorded.</p>}
        <select aria-label="Mission" value={mission?.id ?? ''} onChange={(e) => { setPlaying(false); setIndex(0); setMission(listing.data?.find((m) => m.id === Number(e.target.value))) }}>
          <option value="">Select mission</option>
          {listing.data?.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.status}</option>)}
        </select>
        <div className="actions"><button disabled={playing || telemetry.length < 2} onClick={() => { if (index === telemetry.length - 1) setIndex(0); setPlaying(true) }}>Play</button><button disabled={!playing} onClick={() => setPlaying(false)}>Pause</button><button disabled={!telemetry.length} onClick={() => { setPlaying(false); setIndex(0) }}>Restart</button></div>
        <label>Speed<select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[0.5, 1, 2, 4].map((s) => <option key={s} value={s}>{s}x</option>)}</select></label>
        <input aria-label="Replay position" disabled={!telemetry.length} type="range" min={0} max={Math.max(0, telemetry.length - 1)} value={index} onChange={(e) => { setPlaying(false); setIndex(Number(e.target.value)) }} />
        {telemetry.length > 0 && index === telemetry.length - 1 && <p role="status">Playback complete</p>}
        <div className="telemetry-grid">
          <div className="telemetry-cell"><span>Packets</span><strong>{telemetry.length}</strong></div>
          <div className="telemetry-cell"><span>Frame</span><strong>{telemetry.length ? index + 1 : 0}</strong></div>
          <div className="telemetry-cell"><span>Battery</span><strong>{currentPoint?.battery.toFixed(1) ?? 'n/a'}%</strong></div>
          <div className="telemetry-cell"><span>Progress</span><strong>{currentPoint?.progress.toFixed(0) ?? 0}%</strong></div>
        </div>
        <p>Timestamp: {currentPoint?.timestamp ?? 'none'}</p>
        {Boolean(recording.data?.alerts.length && telemetry.length) && <div className="timeline-events" aria-label="Replay alert markers">{recording.data?.alerts.filter(alert => Date.parse(alert.timestamp) >= Date.parse(telemetry[0].timestamp)).map(alert => <button key={alert.id} className={`severity-${alert.severity}`} title={`${alert.type} / ${new Date(alert.timestamp).toLocaleTimeString()}`} onClick={() => { const frame = telemetry.findIndex(t => Date.parse(t.timestamp) >= Date.parse(alert.timestamp)); setIndex(frame < 0 ? telemetry.length - 1 : frame); setPlaying(false) }}>{alert.type.replaceAll('_', ' ')}</button>)}</div>}
        <h3>Events</h3>
        {recording.data?.logs.filter((log) => currentPoint && (index === telemetry.length - 1 || Date.parse(log.timestamp) <= Date.parse(currentPoint.timestamp))).map((log) => <p key={log.id}>{log.timestamp} · {log.eventType}: {log.message}</p>)}
      </section>
    </div>
  )
}
