/** React binding for the single inline ghost prediction. */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { AutoPredictionClient } from './auto-client'

export function useAutoSuggestion(
  auto: AutoPredictionClient,
  sessionId: string,
  running: boolean,
): string {
  const store = auto.store(sessionId)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const wasRunning = useRef(running)
  useEffect(() => {
    if (running) {
      // A new/active turn invalidates the previous turn's prediction at once.
      store.reset()
      wasRunning.current = true
      return
    }
    if (wasRunning.current) {
      wasRunning.current = false
      // The turn just finished; ask the Host for the new prediction now.
      store.poke()
    }
  }, [running, store])
  return snapshot.reply
}
