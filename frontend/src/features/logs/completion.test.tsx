import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as client from '../../api/client'
import type { Mission, Telemetry } from '../../types/astra'
import { MissionPlanner } from '../missions/MissionPlanner'
import { LiveMission } from '../live/LiveMission'
import { Replay } from '../replay/Replay'
import { Reports } from '../reports/Reports'
import { ValidationPage } from '../validation/ValidationPage'
import { LogsAlerts } from './LogsAlerts'
import { usePolling } from './usePolling'
import { Fleet } from '../fleet/Fleet'

vi.mock('../../components/MissionMap', () => ({ MissionMap: () => <div data-testid="map" /> }))
vi.mock('../../api/client', () => ({
  listMissions: vi.fn(), createMission: vi.fn(), updateMission: vi.fn(), deleteMission: vi.fn(),
  getTelemetry: vi.fn(), getLogs: vi.fn(), getAlerts: vi.fn(), getConnection: vi.fn(), getMission: vi.fn(),
  commandMission: vi.fn(), acknowledgeAlert: vi.fn(), getAudit: vi.fn(), runValidationBenchmark: vi.fn(),
  getMetrics: vi.fn(), getReport: vi.fn(), errorMessage: (e: Error) => e.message,
  listVehicles: vi.fn(), launchVehicle: vi.fn(), closeVehicle: vi.fn(),
}))

const mission: Mission = {
  id: 1, name: 'Test route', description: 'Inspection', vehicleId: 'SITL', status: 'CREATED',
  createdBy: 'operator', createdAt: '', updatedAt: '', estimatedDistance: 1,
  estimatedBatteryUsage: 5, estimatedBatteryReserve: 95,
  waypoints: [
    { sequence: 1, latitude: 12, longitude: 77, altitude: 40 },
    { sequence: 2, latitude: 13, longitude: 78, altitude: 45 },
  ],
}
const packets: Telemetry[] = [0, 1].map((i) => ({ id: i, missionId: 1, timestamp: `2026-11-27T00:00:0${i}Z`, latitude: 12, longitude: 77, altitude: 40, battery: 95, progress: i * 100, missionStatus: 'EXECUTING' }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(client.listMissions).mockResolvedValue([mission])
  vi.mocked(client.getMission).mockResolvedValue(mission)
  vi.mocked(client.getTelemetry).mockResolvedValue(packets)
  vi.mocked(client.getLogs).mockResolvedValue([])
  vi.mocked(client.getAlerts).mockResolvedValue([])
  vi.mocked(client.getConnection).mockResolvedValue({ status: 'IDLE' })
  vi.mocked(client.getMetrics).mockResolvedValue({ parsingSuccessRate: 0.98 })
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('Mission workflow completion', () => {
  it('launches managed autopilots and gates planning on a real GPS fix', async () => {
    const vehicle = { id: 'ArduPilot-01', name: 'Copter One', adapter: 'ArduPilotSITL', status: 'READY', systemId: 1, mode: 'STABILIZE', armed: false, gpsFix: 3, latitude: 12.9716, longitude: 77.5946, homeLatitude: 12.9716, homeLongitude: 77.5946, altitude: 0, battery: -1 }
    vi.mocked(client.listVehicles).mockResolvedValue({ bridgeAvailable: true, vehicles: [vehicle] })
    vi.mocked(client.launchVehicle).mockResolvedValue(vehicle)
    const plan = vi.fn()
    render(<Fleet onPlan={plan} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Plan Mission' }))
    expect(plan).toHaveBeenCalledWith(vehicle)
    expect(screen.getByText('Battery unavailable')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Launch Virtual Copter' }))
    await waitFor(() => expect(client.launchVehicle).toHaveBeenCalledWith({ name: 'Evaluation Copter', latitude: 12.9716, longitude: 77.5946 }))
  })

  it('uses landing semantics and hides embedded fault injection for external autopilots', async () => {
    const flying = { ...mission, vehicleId: 'ArduPilot-01', status: 'EXECUTING' as const }
    vi.mocked(client.getMission).mockResolvedValue(flying)
    vi.mocked(client.getConnection).mockResolvedValue({ status: 'FLYING', adapter: 'ArduPilotSITLAdapter' })
    render(<LiveMission selected={flying} onSelect={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Land and Stop' })).toBeEnabled())
    expect(screen.queryByRole('button', { name: 'Simulate Low Battery' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset Simulation' })).toBeDisabled()
    expect(screen.getByText('Adapter: ArduPilotSITLAdapter')).toBeInTheDocument()
  })

  it('plans short waypoint routes at the selected autopilot launch location', async () => {
    render(<MissionPlanner vehicle={{ id: 'ArduPilot-02', name: 'Copter Two', adapter: 'ArduPilotSITL', status: 'READY', systemId: 2, mode: 'STABILIZE', armed: false, gpsFix: 3, latitude: 28, longitude: 77, homeLatitude: 28, homeLongitude: 77, altitude: 0, battery: 100 }} onSelect={vi.fn()} />)
    expect(screen.getByLabelText('Vehicle ID')).toHaveValue('ArduPilot-02')
    expect(screen.getByLabelText('Waypoint 1 latitude')).toHaveValue(28)
    expect(screen.getByLabelText('Waypoint 1 altitude')).toHaveValue(15)
  })

  it('edits coordinates, reorders, saves using PUT, and deletes a saved mission', async () => {
    vi.mocked(client.updateMission).mockResolvedValue(mission)
    vi.mocked(client.deleteMission).mockResolvedValue(undefined)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<MissionPlanner onSelect={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Test route' }))
    fireEvent.change(screen.getByLabelText('Waypoint 1 latitude'), { target: { value: '14' } })
    fireEvent.click(screen.getByRole('button', { name: 'Move waypoint 1 down' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(client.updateMission).toHaveBeenCalledWith(1, expect.objectContaining({ waypoints: [
      expect.objectContaining({ sequence: 1, latitude: 13 }),
      expect.objectContaining({ sequence: 2, latitude: 14 }),
    ] })))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete Test route' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Delete Test route' }))
    await screen.findByText('No saved missions.')
    expect(client.createMission).not.toHaveBeenCalled()
  })

  it('gates live commands by backend state and removes fabricated launch confirmations', async () => {
    const paused = { ...mission, status: 'PAUSED' as const }
    vi.mocked(client.getMission).mockResolvedValue(paused)
    vi.mocked(client.getConnection).mockResolvedValue({ status: 'PAUSED' })
    render(<LiveMission selected={paused} onSelect={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Resume' })).toBeEnabled())
    expect(screen.getByRole('button', { name: 'Start Mission' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Emergency Stop' })).toBeEnabled()
    expect(screen.queryByText('Adapter handshake confirmed')).not.toBeInTheDocument()
  })

  it('plays at the selected speed, ends, and replays from the beginning', async () => {
    vi.mocked(client.getLogs).mockResolvedValue([{ id: 1, missionId: 1, timestamp: packets[1].timestamp, eventType: 'FINISHED', message: 'Arrived', metadata: '{}' }])
    render(<Replay />)
    await screen.findByRole('option', { name: /Test route/ })
    fireEvent.change(screen.getByLabelText('Mission'), { target: { value: '1' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled())
    vi.useFakeTimers()
    fireEvent.change(screen.getByLabelText('Speed'), { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    act(() => { vi.advanceTimersByTime(250) })
    expect(screen.getByText('Playback complete')).toBeInTheDocument()
    expect(screen.getByText(/FINISHED: Arrived/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect(screen.queryByText('Playback complete')).not.toBeInTheDocument()
    expect(screen.queryByText(/FINISHED: Arrived/)).not.toBeInTheDocument()
  })

  it('shows report failures without starting a download and formats measured rates', async () => {
    vi.mocked(client.getReport).mockRejectedValue(new Error('Report unavailable'))
    render(<Reports token="token" />)
    await screen.findByText('98.0%')
    fireEvent.click(screen.getByRole('button', { name: 'Download Mission Report PDF' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Report unavailable')
    expect(client.getReport).toHaveBeenCalledWith(1, 'token')
    expect(screen.getByRole('button', { name: 'Download Mission Report PDF' })).toBeEnabled()
  })

  it('runs the synchronous validation benchmark and displays its measured summary', async () => {
    vi.mocked(client.runValidationBenchmark).mockResolvedValue({ medianLatencyMs: 12 })
    render(<ValidationPage onSelect={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Run Validation Benchmark' }))
    expect(await screen.findByText('medianLatencyMs')).toBeInTheDocument()
    expect(screen.getByText('12')).toBeInTheDocument()
    expect(client.runValidationBenchmark).toHaveBeenCalledOnce()
  })

  it('acknowledges an alert and refreshes the persisted acknowledgement', async () => {
    const alert = { id: 7, missionId: 1, timestamp: '', severity: 'WARNING' as const, type: 'BATTERY', message: 'Low battery', acknowledged: false }
    vi.mocked(client.getAlerts).mockResolvedValue([alert])
    vi.mocked(client.acknowledgeAlert).mockImplementation(async () => {
      vi.mocked(client.getAlerts).mockResolvedValue([{ ...alert, acknowledged: true }])
      return { ...alert, acknowledged: true }
    })
    render(<LogsAlerts />)
    await screen.findByRole('option', { name: 'Test route' })
    fireEvent.change(screen.getByLabelText('Mission'), { target: { value: '1' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Acknowledge' }))
    expect(await screen.findByRole('button', { name: 'Acknowledged' })).toBeDisabled()
    expect(client.acknowledgeAlert).toHaveBeenCalledWith(7)
  })

  it('discards stale results when switching mission and never overlaps polls', async () => {
    let finish!: (value: string) => void
    const old = vi.fn(() => new Promise<string>((resolve) => { finish = resolve }))
    const next = vi.fn(async () => 'new mission')
    const { result, rerender } = renderHook(({ id }) => usePolling(id, id === 1 ? old : next, 100), { initialProps: { id: 1 } })
    vi.useFakeTimers()
    act(() => { vi.advanceTimersByTime(500) })
    expect(old).toHaveBeenCalledOnce()
    rerender({ id: 2 })
    await act(async () => { await Promise.resolve() })
    await act(async () => { finish('stale mission') })
    expect(result.current.data).toBe('new mission')
  })
})
