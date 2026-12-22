/**
 * Browser-side polling client for the Host-generated single prediction. One
 * store per session feeds GhostOverlay and keeps one RPC loop while mounted.
 */
import { NEXT_PROMPT_CHANNEL, NEXT_PROMPT_RPC_GET } from '../shared.mjs'

export interface AutoPredictionSnapshot {
  readonly reply: string
}

export interface AutoStoreFace {
  subscribe(listener: () => void): () => void
  getSnapshot(): AutoPredictionSnapshot
  poke(): void
  reset(): void
}

interface ConnectionFace {
  rpc: {
    call(channel: string, endpoint: string, payload: unknown, signal?: AbortSignal): Promise<any>
  }
}

const EMPTY_SNAPSHOT: AutoPredictionSnapshot = Object.freeze({ reply: '' })
const PENDING_POLL_MS = 350
const READY_POLL_MS = 3000
const IDLE_POLL_MS = 1500
const RESET_POLL_MS = 1000

class SessionPredictionStore implements AutoStoreFace {
  private readonly listeners = new Set<() => void>()
  private snapshot: AutoPredictionSnapshot = EMPTY_SNAPSHOT
  private timer: ReturnType<typeof setTimeout> | undefined
  private controller: AbortController | undefined
  private inFlight = false
  private stopped = true
  private disposed = false

  constructor(private readonly sessionId: string, private readonly connection: ConnectionFace) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) this.start()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.stop()
    }
  }

  getSnapshot = (): AutoPredictionSnapshot => this.snapshot

  poke = (): void => {
    if (this.stopped || this.disposed) return
    this.clearTimer()
    void this.poll()
  }

  reset = (): void => {
    if (this.disposed) return
    this.clearTimer()
    this.controller?.abort()
    this.controller = undefined
    this.inFlight = false
    this.setSnapshot(EMPTY_SNAPSHOT)
    if (!this.stopped) this.timer = setTimeout(() => { void this.poll() }, RESET_POLL_MS)
  }

  dispose(): void {
    this.disposed = true
    this.stop()
    this.listeners.clear()
  }

  private start(): void {
    if (this.disposed) return
    this.stopped = false
    this.poke()
  }

  private stop(): void {
    this.stopped = true
    this.clearTimer()
    this.controller?.abort()
    this.controller = undefined
    this.inFlight = false
    this.setSnapshot(EMPTY_SNAPSHOT)
  }

  private clearTimer(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  private schedule(delay: number): void {
    this.clearTimer()
    if (this.stopped || this.disposed) return
    this.timer = setTimeout(() => { void this.poll() }, delay)
  }

  private setSnapshot(next: AutoPredictionSnapshot): void {
    const previous = this.snapshot
    if (previous === next) return
    if (previous.reply === next.reply) return
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }

  private async poll(): Promise<void> {
    if (this.stopped || this.disposed || this.inFlight) return
    this.clearTimer()
    this.inFlight = true
    const controller = new AbortController()
    this.controller = controller
    let delay = IDLE_POLL_MS
    try {
      const result = await this.connection.rpc.call(
        NEXT_PROMPT_CHANNEL,
        NEXT_PROMPT_RPC_GET,
        { sessionId: this.sessionId },
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (result?.ok) {
        const value = result.value
        const reply = value?.state === 'ready' && typeof value.reply === 'string' ? value.reply : ''
        this.setSnapshot(reply === '' ? EMPTY_SNAPSHOT : Object.freeze({ reply }))
        delay = value?.state === 'pending' ? PENDING_POLL_MS : value?.state === 'ready' ? READY_POLL_MS : IDLE_POLL_MS
      } else {
        this.setSnapshot(EMPTY_SNAPSHOT)
      }
    } catch {
      // A transport cancellation or transient failure simply leaves the ghost
      // hidden until the next scheduled poll. Never log a per-poll error burst.
      if (!controller.signal.aborted) this.setSnapshot(EMPTY_SNAPSHOT)
    } finally {
      // reset()/stop() may have aborted this request and started a new one;
      // only the still-current request owns the scheduling state.
      if (this.controller === controller) {
        this.controller = undefined
        this.inFlight = false
        if (!this.stopped && !this.disposed) this.schedule(delay)
      }
    }
  }
}

export class AutoPredictionClient {
  private readonly stores = new Map<string, SessionPredictionStore>()

  constructor(private readonly connection: ConnectionFace) {}

  store(sessionId: string): AutoStoreFace {
    let store = this.stores.get(sessionId)
    if (store === undefined) {
      store = new SessionPredictionStore(sessionId, this.connection)
      this.stores.set(sessionId, store)
    }
    return store
  }

  dispose(): void {
    for (const store of this.stores.values()) store.dispose()
    this.stores.clear()
  }
}
