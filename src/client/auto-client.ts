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
  setFocused(value: boolean): void
  dismiss(): void
  request(): boolean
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
  private policy = 'mounted'
  private focused = false
  private manual = false
  private queued = false
  private cursor?: number
  private dismissed?: number
  private previousState = ''
  private delay = 0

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

  setFocused = (value: boolean): void => {
    if (this.focused === value) return
    this.focused = value
    if (value && this.policy === 'active-only') this.poke()
  }

  dismiss = (): void => {
    if (!this.snapshot.reply || this.cursor === undefined) return
    this.dismissed = this.cursor
    this.setSnapshot(EMPTY_SNAPSHOT)
  }

  request = (): boolean => {
    if (this.stopped || this.disposed || this.policy !== 'manual') return false
    this.dismissed = undefined
    this.manual = true
    this.poke()
    return true
  }

  poke = (): void => {
    if (this.stopped || this.disposed) return
    this.previousState = ''
    if (this.inFlight) {
      this.queued = true
      return
    }
    this.clearTimer()
    void this.poll()
  }

  reset = (): void => {
    if (this.disposed) return
    this.dismissed = undefined
    this.cancel()
    if (!this.stopped) this.schedule(RESET_POLL_MS)
  }

  private cancel(): void {
    this.manual = false
    this.queued = false
    this.previousState = ''
    this.clearTimer()
    this.controller?.abort()
    this.controller = undefined
    this.inFlight = false
    this.setSnapshot(EMPTY_SNAPSHOT)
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
    this.focused = false
    this.cancel()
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
    const focused = this.focused
    const manual = this.manual
    this.manual = false
    let delay = IDLE_POLL_MS
    try {
      const result = await this.connection.rpc.call(
        NEXT_PROMPT_CHANNEL,
        NEXT_PROMPT_RPC_GET,
        { sessionId: this.sessionId, details: true, focused, manual },
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (result?.ok) {
        const value = result.value
        this.policy = result.policy
        if (!focused && this.focused && this.policy === 'active-only') this.queued = true
        const state = value?.state
        const reply = state === 'ready' && typeof value.reply === 'string' ? value.reply : ''
        this.cursor = result.cursor
        const visible = this.dismissed !== undefined && this.dismissed === this.cursor ? '' : reply
        const key = JSON.stringify([state, this.cursor, reply, this.policy])
        const base = state === 'ready' ? READY_POLL_MS : IDLE_POLL_MS
        delay = state === 'pending' ? PENDING_POLL_MS
          : this.previousState === key ? Math.min(base * 8, this.delay * 2) : base
        this.previousState = key
        this.delay = delay
        this.setSnapshot(visible === '' ? EMPTY_SNAPSHOT : Object.freeze({ reply: visible }))
      } else {
        this.previousState = ''
        this.setSnapshot(EMPTY_SNAPSHOT)
      }
    } catch {
      // A transport cancellation or transient failure simply leaves the ghost
      // hidden until the next scheduled poll. Never log a per-poll error burst.
      if (!controller.signal.aborted) {
        this.previousState = ''
        this.setSnapshot(EMPTY_SNAPSHOT)
      }
    } finally {
      // reset()/stop() may have aborted this request and started a new one;
      // only the still-current request owns the scheduling state.
      if (this.controller === controller) {
        this.controller = undefined
        this.inFlight = false
        if (this.queued) {
          this.queued = false
          this.poke()
        } else this.schedule(delay)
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

  refresh(): void {
    for (const store of this.stores.values()) store.poke()
  }

  dispose(): void {
    for (const store of this.stores.values()) store.dispose()
    this.stores.clear()
  }
}
