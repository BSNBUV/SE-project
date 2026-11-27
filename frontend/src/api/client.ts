import axios from 'axios'
import type { Alert, Mission, MissionLog, SessionUser, SimulatedVehicle, Telemetry, Waypoint } from '../types/astra'

const API_BASE = import.meta.env.VITE_API_BASE ?? 'http://localhost:8080/api'

export const api = axios.create({ baseURL: API_BASE })
api.defaults.timeout = 15000

export function errorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data
    return (typeof data === 'string' ? data : data?.message ?? data?.detail ?? data?.error) || error.message
  }
  return error instanceof Error ? error.message : 'Request failed'
}

api.interceptors.response.use((response) => response, (error: unknown) => {
  if (axios.isAxiosError(error) && error.response?.status === 401 && error.config?.url !== '/auth/login') {
    window.dispatchEvent(new CustomEvent('astra-auth-expired'))
  }
  window.dispatchEvent(new CustomEvent('astra-error', { detail: errorMessage(error) }))
  return Promise.reject(error)
})

export type MissionPayload = { name: string; description: string; vehicleId: string; waypoints: Waypoint[] }

export async function updateMission(id: number, payload: MissionPayload) {
  return (await api.put<Mission>(`/missions/${id}`, payload)).data
}

export async function deleteMission(id: number) {
  await api.delete(`/missions/${id}`)
}

export async function acknowledgeAlert(id: number) {
  return (await api.post<Alert>(`/alerts/${id}/acknowledge`)).data
}

export async function getConnection(id: number) {
  return (await api.get<{ status: string; adapter?: string }>(`/missions/${id}/connection`)).data
}

export async function listVehicles() {
  return (await api.get<{ bridgeAvailable: boolean; vehicles: SimulatedVehicle[]; message?: string }>('/vehicles')).data
}

export async function launchVehicle(payload: { name: string; latitude: number; longitude: number }) {
  return (await api.post<SimulatedVehicle>('/vehicles', payload)).data
}

export async function closeVehicle(id: string) {
  await api.post(`/vehicles/${id}/close`)
}

export async function getAudit() {
  return (await api.get<MissionLog[]>('/admin/audit')).data
}

export async function runValidationBenchmark() {
  return (await api.post<Record<string, unknown>>('/benchmarks/validation', undefined, { timeout: 20000 })).data
}

export async function getReport(id: number, token: string) {
  return (await api.get<Blob>(`/missions/${id}/report`, {
    responseType: 'blob', headers: { Authorization: `Bearer ${token}` },
  })).data
}

export function setAuthToken(token?: string) {
  if (token) api.defaults.headers.common.Authorization = `Bearer ${token}`
  else delete api.defaults.headers.common.Authorization
}

export async function login(username: string, password: string) {
  const { data } = await api.post<SessionUser>('/auth/login', { username, password })
  setAuthToken(data.token)
  return data
}

export async function listMissions() {
  return (await api.get<Mission[]>('/missions')).data
}

export async function createMission(payload: { name: string; description: string; vehicleId: string; waypoints: Waypoint[] }) {
  return (await api.post<Mission>('/missions', payload)).data
}

export async function commandMission(id: number, command: string) {
  return (await api.post<Mission>(`/missions/${id}/${command}`, undefined, { timeout: 90000 })).data
}

export async function getMission(id: number) {
  return (await api.get<Mission>(`/missions/${id}`)).data
}

export async function getTelemetry(id: number) {
  return (await api.get<Telemetry[]>(`/missions/${id}/telemetry`)).data
}

export async function getAlerts(id: number) {
  return (await api.get<Alert[]>(`/missions/${id}/alerts`)).data
}

export async function getLogs(id: number) {
  return (await api.get<MissionLog[]>(`/missions/${id}/logs`)).data
}

export async function getDashboard() {
  return (await api.get('/dashboard')).data
}

export async function getMetrics() {
  return (await api.get('/metrics')).data
}

export function reportUrl(id: number) {
  return `${API_BASE}/missions/${id}/report`
}
