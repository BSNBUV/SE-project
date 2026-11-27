import { useState } from 'react'
import { acknowledgeAlert, errorMessage, getAlerts, getAudit, getLogs, listMissions } from '../../api/client'
import { usePolling } from './usePolling'

export function LogsAlerts({ isAdmin = false }: { isAdmin?: boolean }) {
  const [missionId, setMissionId] = useState<number>()
  const [audit, setAudit] = useState(false)
  const [pending, setPending] = useState<number>()
  const [error, setError] = useState('')
  const [severity, setSeverity] = useState('ALL')
  const listing = usePolling('missions', listMissions)
  const records = usePolling(audit ? 'audit' : missionId, async () => {
    if (audit) return { logs: await getAudit(), alerts: [] }
    const [logs, alerts] = await Promise.all([getLogs(missionId!), getAlerts(missionId!)])
    return { logs, alerts }
  }, 3000)

  async function acknowledge(id: number) {
    setPending(id); setError('')
    try { await acknowledgeAlert(id); records.refresh() } catch (e) { setError(errorMessage(e)) } finally { setPending(undefined) }
  }

  return <div className="grid">
    <section className="panel span-12 stack">
      <h2>Logs / Alerts</h2>
      <div className="actions">
        <select aria-label="Mission" disabled={audit} value={missionId ?? ''} onChange={(e) => { setMissionId(e.target.value ? Number(e.target.value) : undefined); setError('') }}>
          <option value="">Select mission</option>
          {listing.data?.map((mission) => <option key={mission.id} value={mission.id}>{mission.name}</option>)}
        </select>
        {isAdmin && <label className="checkbox-label"><input type="checkbox" checked={audit} onChange={(e) => { setAudit(e.target.checked); setError('') }} />Admin audit</label>}
        <button onClick={() => { listing.refresh(); records.refresh() }}>Refresh</button>
      </div>
      {(error || listing.error || records.error) && <p role="alert">{error || listing.error || records.error}</p>}
      {(listing.loading || records.loading) && <p role="status">Loading records...</p>}
      {!audit && !missionId && <p>No mission selected.</p>}
    </section>
    {!audit && <section className="panel span-6 stack">
      <h3>Alerts</h3>
      <label>Severity<select value={severity} onChange={(e) => setSeverity(e.target.value)}>{['ALL', 'INFO', 'WARNING', 'CRITICAL'].map((s) => <option key={s}>{s}</option>)}</select></label>
      {records.data?.alerts.filter((alert) => severity === 'ALL' || alert.severity === severity).map((alert) => <div key={alert.id} className={`severity-${alert.severity}`}><p>{alert.timestamp} · {alert.severity} · {alert.type}: {alert.message}</p><button disabled={pending !== undefined || alert.acknowledged} onClick={() => acknowledge(alert.id)}>{alert.acknowledged ? 'Acknowledged' : 'Acknowledge'}</button></div>)}
      {records.data && !records.data.alerts.some((a) => severity === 'ALL' || a.severity === severity) && <p>No alerts.</p>}
    </section>}
    <section className={`panel ${audit ? 'span-12' : 'span-6'}`}>
      <h3>{audit ? 'Admin Audit' : 'Mission Events'}</h3>
      {records.data?.logs.map((log) => <div key={log.id}><p>{log.timestamp} · Mission {log.missionId} · {log.eventType}: {log.message}</p>{log.metadata && log.metadata !== '{}' && <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{log.metadata}</pre>}</div>)}
      {records.data?.logs.length === 0 && <p>No events.</p>}
    </section>
  </div>
}
