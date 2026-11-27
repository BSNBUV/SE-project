import { useEffect, useRef, useState } from 'react'
import { errorMessage } from '../../api/client'

export function usePolling<T>(key: string | number | undefined, load: () => Promise<T>, interval = 0, enabled = true) {
  const loader = useRef(load)
  loader.current = load
  const [state, setState] = useState<{ key?: string | number; data?: T; loading: boolean; error: string }>({ loading: false, error: '' })
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (key === undefined || !enabled) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    setState({ key, loading: true, error: '' })
    async function poll() {
      try {
        const data = await loader.current()
        if (active) setState({ key, data, loading: false, error: '' })
      } catch (e) {
        if (active) setState((old) => ({ ...old, key, loading: false, error: errorMessage(e) }))
      } finally {
        if (active && interval) timer = setTimeout(poll, interval)
      }
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [key, interval, revision, enabled])
  return { ...(state.key === key ? state : { data: undefined, loading: key !== undefined, error: '' }), refresh: () => setRevision((n) => n + 1) }
}
