import { useEffect } from 'react'
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import type { Telemetry, Waypoint } from '../types/astra'

const waypointIcon = (sequence: number, complete = false) => new L.DivIcon({ className: `waypoint-marker ${complete ? 'waypoint-complete' : ''}`, html: String(sequence), iconSize: [34, 34] })
const vehicleIcon = new L.DivIcon({ className: 'vehicle-marker', html: '<span></span>', iconSize: [42, 42] })

function ClickHandler({ onAdd }: { onAdd?: (lat: number, lng: number) => void }) {
  useMapEvents({
    click: (event) => onAdd?.(event.latlng.lat, event.latlng.lng),
  })
  return null
}

function FitRoute({ route }: { route: [number, number][] }) {
  const map = useMap()
  const bounds = JSON.stringify(route)
  useEffect(() => {
    const points: [number, number][] = JSON.parse(bounds)
    if (points.length) map.fitBounds(L.latLngBounds(points), { padding: [30, 30], maxZoom: 16, animate: false })
  }, [map, bounds])
  return null
}

export function MissionMap({ waypoints: input, telemetry, trail = [], onAdd, onMove, small = false }: { waypoints: Waypoint[]; telemetry?: Telemetry; trail?: Telemetry[]; onAdd?: (lat: number, lng: number) => void; onMove?: (index: number, lat: number, lng: number) => void; small?: boolean }) {
  const waypoints = input.filter((w) => Number.isFinite(w.latitude) && Math.abs(w.latitude) <= 90 && Number.isFinite(w.longitude) && Math.abs(w.longitude) <= 180)
  const center: [number, number] = waypoints[0] ? [waypoints[0].latitude, waypoints[0].longitude] : [12.9716, 77.5946]
  const route = waypoints.map((w) => [w.latitude, w.longitude] as [number, number])
  return (
    <MapContainer className={`map ${small ? 'small-map' : ''}`} center={center} zoom={14} scrollWheelZoom zoomAnimation={false} fadeAnimation={false}>
      <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      <ClickHandler onAdd={onAdd} />
      <FitRoute route={route} />
      {route.length > 1 && <Polyline positions={route} pathOptions={{ color: '#6ee7d8', weight: 4 }} />}
      {trail.length > 1 && <Polyline positions={trail.map(t => [t.latitude, t.longitude] as [number, number])} pathOptions={{ color: '#f4ce76', weight: 3, dashArray: '6 5' }} />}
      {waypoints.map((w) => (
        <Marker key={`${w.sequence}-${w.latitude}-${w.longitude}`} position={[w.latitude, w.longitude]} icon={waypointIcon(w.sequence, Boolean(telemetry && (w.sequence - 1) / Math.max(1, waypoints.length - 1) * 100 <= telemetry.progress))} draggable={Boolean(onMove)} eventHandlers={{ dragend: (event) => { const point = (event.target as L.Marker).getLatLng(); onMove?.(input.indexOf(w), point.lat, point.lng) } }}>
          <Popup>Waypoint {w.sequence}<br />Alt {w.altitude}m</Popup>
        </Marker>
      ))}
      {telemetry && (
        <Marker position={[telemetry.latitude, telemetry.longitude]} icon={vehicleIcon} title="Simulated vehicle" alt="Simulated vehicle">
          <Popup>Battery {telemetry.battery.toFixed(1)}%<br />Progress {telemetry.progress.toFixed(0)}%</Popup>
        </Marker>
      )}
    </MapContainer>
  )
}
