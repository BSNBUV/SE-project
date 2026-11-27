import axios from 'axios'
import { afterEach, expect, it, vi } from 'vitest'
import { api, getReport } from '../../api/client'

afterEach(() => { vi.restoreAllMocks() })

it('rejects failed report responses and emits the shell toast event with a string detail', async () => {
  const listener = vi.fn()
  window.addEventListener('astra-error', listener)
  const original = api.defaults.adapter
  api.defaults.adapter = async (config) => {
    throw new axios.AxiosError('Request failed with status code 403', 'ERR_BAD_REQUEST', config, undefined, {
      config, status: 403, statusText: 'Forbidden', headers: {}, data: { message: 'Access denied' },
    })
  }
  try {
    await expect(getReport(3, 'session')).rejects.toThrow('403')
    expect(listener).toHaveBeenCalledOnce()
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toBe('Access denied')
  } finally {
    api.defaults.adapter = original
    window.removeEventListener('astra-error', listener)
  }
})
