import { useEffect, useState } from 'react'
import { createMission, deleteMission, errorMessage, listMissions, updateMission } from '../../api/client'
import { ArrowDown, ArrowUp, Copy, Pencil, Trash2 } from 'lucide-react'
import { MissionMap } from '../../components/MissionMap'
import type { Mission, SimulatedVehicle, Waypoint } from '../../types/astra'

const demoRoute: Waypoint[] = [
  { sequence: 1, latitude: 12.9716, longitude: 77.5946, altitude: 40 },
  { sequence: 2, latitude: 12.973, longitude: 77.5961, altitude: 45 },
  { sequence: 3, latitude: 12.9742, longitude: 77.5938, altitude: 42 },
  { sequence: 4, latitude: 12.9721, longitude: 77.5927, altitude: 38 },
]

export function MissionPlanner({ onSelect, vehicle }: { onSelect: (mission: Mission) => void; vehicle?: SimulatedVehicle }) {
  const initialRoute: Waypoint[] = vehicle ? [[0, 0], [0.0003, 0], [0.0003, 0.0003], [0, 0.0003]].map(([lat, lon], i) => ({ sequence: i + 1, latitude: vehicle.homeLatitude + lat, longitude: vehicle.homeLongitude + lon, altitude: 15 })) : demoRoute
  const [missions, setMissions] = useState<Mission[]>([])
  const [name, setName] = useState(() => `LAB_ROUTE_${new Date().getMinutes()}${new Date().getSeconds()}`)
  const [description, setDescription] = useState('Interactive planned SITL route')
  const [waypoints, setWaypoints] = useState<Waypoint[]>(initialRoute)
  const [editing, setEditing] = useState<Mission>()
  const [vehicleId, setVehicleId] = useState(vehicle?.id ?? 'Astra-SITL-01')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  const load = () => listMissions().then(setMissions)
  useEffect(() => { let active = true; listMissions().then((rows) => { if (active) setMissions(rows) }).catch((e) => { if (active) setError(errorMessage(e)) }).finally(() => { if (active) setLoading(false) }); return () => { active = false } }, [])

  function addWaypoint(latitude: number, longitude: number) {
    setWaypoints((items) => [...items, { sequence: items.length + 1, latitude, longitude, altitude: 45 }])
  }

  function updateCoordinate(index: number, field: 'latitude' | 'longitude' | 'altitude', value: number) {
    setSaved(false)
    setWaypoints((items) => items.map((w, i) => i === index ? { ...w, [field]: value } : w))
  }

  function move(index: number, offset: number) {
    setWaypoints((items) => {
      const next = [...items]
      ;[next[index], next[index + offset]] = [next[index + offset], next[index]]
      return next.map((w, i) => ({ ...w, sequence: i + 1 }))
    })
  }

  const valid = name.trim() && vehicleId.trim() && waypoints.length >= 2 && waypoints.every((w) =>
    Number.isFinite(w.latitude) && Math.abs(w.latitude) <= 90 && Number.isFinite(w.longitude) && Math.abs(w.longitude) <= 180 && Number.isFinite(w.altitude) && w.altitude > 0)

  async function destroy(mission: Mission) {
    if (!window.confirm(`Delete mission ${mission.name}?`)) return
    setBusy(true); setError('')
    try {
      await deleteMission(mission.id)
      setMissions((rows) => rows.filter((row) => row.id !== mission.id))
      if (editing?.id === mission.id) setEditing(undefined)
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  function remove(index: number) {
    setWaypoints((items) => items.filter((_, i) => i !== index).map((w, i) => ({ ...w, sequence: i + 1 })))
  }

  async function save() {
    if (!valid || busy) return
    setBusy(true); setError('')
    try {
      const payload = { name: name.trim(), description, vehicleId: vehicleId.trim(), waypoints: waypoints.map(({ sequence, latitude, longitude, altitude }) => ({ sequence, latitude, longitude, altitude })) }
      const mission = editing ? await updateMission(editing.id, payload) : await createMission(payload)
      setEditing(mission)
      setSaved(true)
      await load()
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  return (
    <div className="grid">
      <section className="panel span-8">
        <h2>Mission Planner</h2>
        <MissionMap waypoints={waypoints} onAdd={busy ? undefined : addWaypoint} onMove={busy ? undefined : (i, lat, lng) => { updateCoordinate(i, 'latitude', lat); updateCoordinate(i, 'longitude', lng) }} />
      </section>
      <section className="panel span-4 stack">
        <h2>Route</h2>
        {error && <p role="alert">{error}</p>}
        {loading && <p role="status">Loading missions...</p>}
        {saved && <p className="success-banner" role="status">Mission saved. Ready for validation.</p>}
        <fieldset disabled={busy} className="stack" style={{ minWidth: 0, border: 0, padding: 0, margin: 0 }}>
        <label>Mission name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Vehicle ID<input value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} /></label>
        <label>Description<textarea value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <div className="actions">
          <button onClick={() => setWaypoints(initialRoute)}>Generate Demo Route</button>
          <button onClick={() => addWaypoint((vehicle?.homeLatitude ?? 12.9716) + waypoints.length * 0.0001, (vehicle?.homeLongitude ?? 77.5946) + waypoints.length * 0.0001)}>Add Waypoint</button>
          <button onClick={() => setWaypoints([])}>Clear Route</button>
          <button className="primary" onClick={save} disabled={!valid || busy}>{busy ? 'Saving...' : editing ? 'Save Changes' : 'Save Mission'}</button>
          <button onClick={() => { setEditing(undefined); setName('New mission'); setDescription(''); setWaypoints([]) }}>New Mission</button>
          {editing && <button disabled={JSON.stringify(waypoints.map(({ sequence, latitude, longitude, altitude }) => ({ sequence, latitude, longitude, altitude }))) !== JSON.stringify(editing.waypoints.map(({ sequence, latitude, longitude, altitude }) => ({ sequence, latitude, longitude, altitude }))) || name.trim() !== editing.name || description !== editing.description || vehicleId.trim() !== editing.vehicleId} onClick={() => onSelect(editing)}>Validate Mission</button>}
        </div>
        <div style={{ overflowX: 'auto' }}><table className="table"><thead><tr><th>#</th><th>Lat</th><th>Lng</th><th>Alt</th><th /></tr></thead><tbody>
          {waypoints.map((w, i) => <tr key={i}><td>{w.sequence}</td>{(['latitude', 'longitude', 'altitude'] as const).map((field) => <td key={field}><input aria-label={`Waypoint ${i + 1} ${field}`} type="number" step="any" value={Number.isNaN(w[field]) ? '' : w[field]} onChange={(e) => updateCoordinate(i, field, e.target.valueAsNumber)} /></td>)}<td><button aria-label={`Move waypoint ${i + 1} up`} title="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button><button aria-label={`Move waypoint ${i + 1} down`} title="Move down" disabled={i === waypoints.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button><button aria-label={`Delete waypoint ${i + 1}`} title="Delete waypoint" onClick={() => remove(i)}><Trash2 size={14} /></button></td></tr>)}
        </tbody></table></div>
        </fieldset>
        <h3>Saved Missions</h3>
        {!loading && missions.length === 0 && <p>No saved missions.</p>}
        {missions.map((m) => <div key={m.id} className="actions"><button onClick={() => onSelect(m)}>{m.name} · {m.status}</button><button className="icon-button" title="Edit mission" aria-label={`Edit ${m.name}`} disabled={busy || Boolean(m.executionStartedAt) || !['CREATED', 'VALIDATED'].includes(m.status)} onClick={() => { setEditing(m); setSaved(false); setName(m.name); setDescription(m.description ?? ''); setVehicleId(m.vehicleId); setWaypoints(m.waypoints.map((w) => ({ ...w }))) }}><Pencil size={16} /></button><button className="icon-button" title="Duplicate mission" aria-label={`Duplicate ${m.name}`} disabled={busy} onClick={() => { setEditing(undefined); setSaved(false); setName(`${m.name} copy`); setDescription(m.description ?? ''); setVehicleId(m.vehicleId); setWaypoints(m.waypoints.map(({ sequence, latitude, longitude, altitude }) => ({ sequence, latitude, longitude, altitude }))) }}><Copy size={16} /></button><button className="icon-button" title="Delete mission" aria-label={`Delete ${m.name}`} disabled={busy || ['EXECUTING', 'PAUSED', 'VALIDATING'].includes(m.status)} onClick={() => destroy(m)}><Trash2 size={16} /></button></div>)}
      </section>
    </div>
  )
}
