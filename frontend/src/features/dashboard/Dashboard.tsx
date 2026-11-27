import { useEffect, useState } from 'react'
import { Activity, Battery, Navigation, RadioTower, Route, ArrowUpRight } from 'lucide-react'
import { getDashboard, listMissions } from '../../api/client'
import { MissionMap } from '../../components/MissionMap'
import type { Alert, Mission, MissionLog, Telemetry } from '../../types/astra'

interface Overview {
  activeMission?: Mission
  latestTelemetry?: Telemetry
  simulatorConnection: string
  recentAlerts: Alert[]
  recentLogs: MissionLog[]
}

export function Dashboard({ onOpen }: { onOpen: (mission: Mission) => void }) {
  const [data, setData] = useState<Overview>()
  const [missions, setMissions] = useState<Mission[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let disposed = false
    let loading = false
    const load = async () => {
      if (loading) return
      loading = true
      try {
        const [overview, plans] = await Promise.all([getDashboard(), listMissions()])
        if (!disposed) { setData(overview); setMissions(plans); setError('') }
      } catch { if (!disposed) setError('Unable to reach mission services. Retrying...') }
      finally { loading = false }
    }
    void load()
    const id = window.setInterval(load, 1500)
    return () => { disposed = true; window.clearInterval(id) }
  }, [])
  const mission = data?.activeMission
  const point = data?.latestTelemetry
  return <div className="grid dashboard-grid">
    <div className="workspace-heading span-12">
      <div><div className="eyebrow">Operations overview</div><h2>Flight Operations</h2><p>{missions.length} missions / {missions.filter(m => m.status === 'COMPLETED').length} completed / {data?.simulatorConnection ?? 'Connecting'}</p></div>
      <span className="badge"><Activity size={14} /> {mission?.vehicleId.startsWith('ArduPilot-') ? 'ArduPilot / MAVLink SITL' : 'Embedded simulation'}</span>
    </div>
    {error && <p className="error-banner span-12" role="alert">{error}</p>}
    <Metric label="Mission State" value={mission?.status ?? 'STANDBY'} icon={Activity} />
    <Metric label="Battery" value={point && point.battery >= 0 ? `${point.battery.toFixed(1)}%` : '--'} icon={Battery} />
    <Metric label="Altitude" value={point ? `${point.altitude.toFixed(1)} m` : '--'} icon={Navigation} />
    <Metric label="Route Progress" value={point ? `${point.progress.toFixed(0)}%` : '0%'} icon={Route} />
    <section className="panel span-8 map-panel">
      <div className="section-heading"><div><div className="eyebrow">Selected vehicle / {mission?.vehicleId ?? 'Astra-SITL-01'}</div><h3>{mission?.name ?? 'Mission airspace'}</h3></div><span className="badge"><RadioTower size={14} /> {data?.simulatorConnection ?? 'Connecting'}</span></div>
      <MissionMap waypoints={mission?.waypoints ?? []} telemetry={point} small />
      <div className="map-caption"><span>GPS {point ? `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}` : '--'}</span><span>Route {mission?.estimatedDistance.toFixed(2) ?? '0.00'} km</span><span>{point ? new Date(point.timestamp).toLocaleTimeString() : 'Awaiting telemetry'}</span></div>
    </section>
    <section className="panel span-4"><div className="section-heading"><h3>Event Feed</h3><span className="badge">Live</span></div>
      <div className="event-list">{data?.recentAlerts.length ? data.recentAlerts.slice(0, 6).map(a => <div key={a.id} className={`event-item severity-${a.severity}`}><small>{new Date(a.timestamp).toLocaleTimeString()} / {a.severity}</small><strong>{a.type.replaceAll('_', ' ')}</strong><p>{a.message}</p></div>) : <div className="empty-state"><RadioTower size={28} /><h3>All clear</h3><p>No operational alerts.</p></div>}</div>
    </section>
    <section className="panel span-8"><div className="section-heading"><h3>Mission Registry</h3><span>{missions.length} plans</span></div><div className="table-scroll"><table className="table"><thead><tr><th>Mission</th><th>Vehicle</th><th>Status</th><th>Validation</th><th /></tr></thead><tbody>{missions.slice(0, 10).map(m => <tr key={m.id}><td><strong>{m.name}</strong><small className="subtext">{m.waypoints.length} waypoints</small></td><td>{m.vehicleId}</td><td><span className={`state state-${m.status}`}>{m.status}</span></td><td className={`status-${m.validationResult}`}>{m.validationResult ?? 'Pending'}</td><td><button className="icon-button" title={`Open ${m.name}`} aria-label={`Open ${m.name}`} onClick={() => onOpen(m)}><ArrowUpRight size={18} /></button></td></tr>)}</tbody></table></div></section>
    <section className="panel span-4"><div className="section-heading"><h3>Activity Log</h3></div><div className="event-list">{data?.recentLogs.slice(0, 6).map(l => <div className="event-item" key={l.id}><small>{new Date(l.timestamp).toLocaleTimeString()}</small><strong>{l.eventType.replaceAll('_', ' ')}</strong><p>{l.message}</p></div>)}{!data?.recentLogs.length && <p className="empty-state">No mission events yet.</p>}</div></section>
  </div>
}

function Metric({ label, value, icon: Icon }: { label: string; value: string; icon: typeof Activity }) {
  return <section className="metric-card span-3"><div><span>{label}</span><strong>{value}</strong></div><Icon size={21} /></section>
}
