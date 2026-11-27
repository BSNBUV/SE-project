import { useState } from 'react'
import { MapPin, PlaneTakeoff, Route, Trash2 } from 'lucide-react'
import { closeVehicle, errorMessage, launchVehicle, listVehicles } from '../../api/client'
import type { SimulatedVehicle } from '../../types/astra'
import { usePolling } from '../logs/usePolling'

export function Fleet({ onPlan }: { onPlan: (vehicle: SimulatedVehicle) => void }) {
  const fleet = usePolling('fleet', listVehicles, 1500)
  const [name, setName] = useState('Evaluation Copter')
  const [latitude, setLatitude] = useState(12.9716)
  const [longitude, setLongitude] = useState(77.5946)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const vehicles = fleet.data?.vehicles ?? []

  async function launch() {
    setBusy(true); setError('')
    try { await launchVehicle({ name: name.trim(), latitude, longitude }); fleet.refresh() }
    catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  async function remove(vehicle: SimulatedVehicle) {
    if (!window.confirm(`Shut down ${vehicle.name} (${vehicle.id})?`)) return
    setBusy(true); setError('')
    try { await closeVehicle(vehicle.id); fleet.refresh() }
    catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  return <div className="grid">
    <section className="panel span-12">
      <div className="actions"><h2>ArduPilot Virtual Fleet</h2><span className={`badge ${fleet.data?.bridgeAvailable ? '' : 'severity-WARNING'}`}>{fleet.data?.bridgeAvailable ? 'MAVLink bridge online' : 'Bridge offline'}</span><span className="badge">{vehicles.length} / 5 vehicles</span><span className="badge">Simulation only</span></div>
      {(error || fleet.error) && <p role="alert">{error || fleet.error}</p>}
      {fleet.loading && <p role="status">Connecting to fleet...</p>}
      {fleet.data && !fleet.data.bridgeAvailable && <p role="alert">{fleet.data.message}</p>}
      <form onSubmit={(e) => { e.preventDefault(); void launch() }}>
        <fieldset disabled={busy || !fleet.data?.bridgeAvailable || vehicles.length >= 5} className="fleet-launch">
          <label>Vehicle name<input required maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
          <label>Launch latitude<input required type="number" step="any" min={-85} max={85} value={latitude} onChange={e => setLatitude(e.target.valueAsNumber)} /></label>
          <label>Launch longitude<input required type="number" step="any" min={-180} max={180} value={longitude} onChange={e => setLongitude(e.target.valueAsNumber)} /></label>
          <button className="primary" type="submit" disabled={!name.trim() || !Number.isFinite(latitude) || !Number.isFinite(longitude)}><PlaneTakeoff size={17} />{busy ? 'Launching...' : 'Launch Virtual Copter'}</button>
        </fieldset>
      </form>
    </section>
    <section className="panel span-12">
      <h2>Autopilot Connections</h2>
      <div style={{ overflowX: 'auto' }}><table className="table fleet-table"><thead><tr><th>Vehicle / MAVLink ID</th><th>State</th><th>Mode / Motors</th><th>GPS</th><th>Position</th><th>Altitude / Battery</th><th>Mission</th><th /></tr></thead><tbody>
        {vehicles.map(vehicle => <tr key={vehicle.id}>
          <td><strong>{vehicle.name}</strong><br /><small>{vehicle.id} / SYS {vehicle.systemId}</small></td>
          <td><span className="badge">{vehicle.status}</span></td>
          <td>{vehicle.mode}<br /><small>{vehicle.armed ? 'ARMED' : 'DISARMED'}</small></td>
          <td>{vehicle.gpsFix >= 3 ? '3D FIX' : 'Acquiring'}</td>
          <td><MapPin size={13} /> {vehicle.latitude.toFixed(6)}<br />{vehicle.longitude.toFixed(6)}</td>
          <td>{vehicle.altitude.toFixed(1)} m<br /><span>{vehicle.battery >= 0 ? `${vehicle.battery.toFixed(0)}%` : 'Battery unavailable'}</span></td>
          <td>{vehicle.missionId ?? '--'}</td>
          <td><div className="actions"><button disabled={busy || vehicle.armed || vehicle.status !== 'READY' || vehicle.gpsFix < 3} onClick={() => onPlan(vehicle)}><Route size={16} />Plan Mission</button><button className="icon-button" aria-label={`Remove ${vehicle.name}`} title="Shut down virtual vehicle" disabled={busy || vehicle.armed} onClick={() => remove(vehicle)}><Trash2 size={16} /></button></div></td>
        </tr>)}
      </tbody></table></div>
      {fleet.data?.bridgeAvailable && !vehicles.length && <p>No virtual vehicles launched.</p>}
    </section>
  </div>
}
