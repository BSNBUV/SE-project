import { useState } from 'react'
import type { FormEvent } from 'react'
import { login } from '../../api/client'
import type { SessionUser } from '../../types/astra'

export function Login({ onLogin }: { onLogin: (user: SessionUser) => void }) {
  const [username, setUsername] = useState('operator')
  const [password, setPassword] = useState('AstraOperator!2026')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      onLogin(await login(username, password))
    } catch {
      setError('Login failed. Check the credentials and that mission services are online.')
    } finally { setBusy(false) }
  }

  return (
    <main className="login">
      <form className="login-card stack" onSubmit={submit}>
        <div className="login-hero">
          <span className="badge simulation-badge">SIMULATION / SITL MODE</span>
          <h1>Astra Command</h1>
          <p>Ground-control operations for mission planning, validation, simulation and flight review.</p>
        </div>
        <label>Username<input autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} /></label>
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {error && <p className="severity-CRITICAL">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Connecting...' : 'Login'}</button>
        <p className="metric">Demo users: operator/AstraOperator!2026, admin/AstraAdmin!2026</p>
      </form>
    </main>
  )
}
