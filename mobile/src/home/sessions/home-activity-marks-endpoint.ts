// Manages one v2 ActivityMarkRegistry endpoint: incremental reads, activityMarksChanged subscription,
// debounced chunked writes, and pending/in-flight protection against concurrent snapshots.
import { hostConnectionEpoch } from '../../query/host-status-query'
import { subscribeSharedClientEvents } from '../../transport/connection/shared-client-events'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import {
  mergeRemoteActivityMarksPatch,
  readEndpointActivityMarks,
  writeEndpointActivityMarks
} from './home-activity-marks-wire'

const SEND_DEBOUNCE_MS = 100
const CHANGE_DEBOUNCE_MS = 250
const CHANGE_MAX_WAIT_MS = 1_000
const RETRY_DELAYS_MS = [1_000, 4_000]

export type HomeActivityMarkEndpointCallbacks = Readonly<{
  onMarksUpdated: (endpoint: HomeActivityMarkEndpoint, reset: boolean) => void
  onWriteSettled: (
    endpoint: HomeActivityMarkEndpoint,
    acknowledgedWirePatch: Readonly<Record<string, number | null>>,
    unsupported: boolean
  ) => void
}>

export class HomeActivityMarkEndpoint {
  epoch: string | null = null
  revision: number | null = null
  connectionEpoch: string | null = null
  hasSnapshot = false
  unsupportedEpoch: string | null = null
  marksByWireKey: Record<string, number>
  pendingPatch: Record<string, number | null> = {}
  pendingAckMarks: Record<string, number> = {}
  inFlightPatch: Record<string, number | null> | null = null

  private reading = false
  private queuedRead = false
  private disposed = false
  private retryAttempt = 0
  private sendTimer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private readRetryTimer: ReturnType<typeof setTimeout> | null = null
  private changeTimer: { firstAt: number; timer: ReturnType<typeof setTimeout> } | null = null
  private stopEvents: (() => void) | null = null
  private stopState: (() => void) | null = null

  constructor(
    readonly endpointKey: string,
    readonly hostId: string,
    readonly client: RpcClient,
    readonly eventClient: RpcClient,
    initialMarks: Readonly<Record<string, number>> | undefined,
    private readonly callbacks: HomeActivityMarkEndpointCallbacks
  ) {
    this.marksByWireKey = { ...initialMarks }
    this.stopEvents = subscribeSharedClientEvents(eventClient, (event) => {
      if (event.type === 'activityMarksChanged') {
        this.noteMarksChanged()
      } else if (event.type === 'ready' && 'replayed' in event) {
        this.read()
      }
    })
    this.stopState = client.onStateChange((state) => {
      if (state === 'connected') {
        this.unsupportedEpoch = null
        this.read()
        if (Object.keys(this.pendingPatch).length > 0) {
          this.scheduleFlush(SEND_DEBOUNCE_MS)
        }
      }
    })
  }

  isWireKeyQueued(wireKey: string): boolean {
    return (
      Object.hasOwn(this.pendingPatch, wireKey) ||
      (this.inFlightPatch !== null && Object.hasOwn(this.inFlightPatch, wireKey))
    )
  }

  readWireMark(wireKey: string): { known: true; value: number | undefined } | { known: false } {
    if (this.unsupportedEpoch !== null) {
      return { known: false }
    }
    if (Object.hasOwn(this.pendingPatch, wireKey)) {
      const value = this.pendingPatch[wireKey]
      return { known: true, value: value === null ? undefined : value }
    }
    if (this.inFlightPatch && Object.hasOwn(this.inFlightPatch, wireKey)) {
      const value = this.inFlightPatch[wireKey]
      return { known: true, value: value === null ? undefined : value }
    }
    if (this.hasSnapshot) {
      return { known: true, value: this.marksByWireKey[wireKey] }
    }
    return { known: false }
  }

  queueWrite(wireKey: string, completedAt: number | null, acknowledgeRead: boolean): void {
    this.pendingPatch[wireKey] = completedAt
    if (completedAt === null) {
      delete this.marksByWireKey[wireKey]
    } else {
      this.marksByWireKey[wireKey] = completedAt
      if (acknowledgeRead) {
        this.pendingAckMarks[wireKey] = completedAt
      }
    }
    this.scheduleFlush(SEND_DEBOUNCE_MS)
  }

  scheduleFlush(delayMs = SEND_DEBOUNCE_MS): void {
    if (this.disposed || this.sendTimer) {
      return
    }
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null
      this.flush()
    }, delayMs)
  }

  read(attempt = 0): void {
    if (this.disposed || this.client.getState() !== 'connected') {
      return
    }
    const connEpoch = hostConnectionEpoch(this.client)
    if (this.unsupportedEpoch !== null && this.unsupportedEpoch === connEpoch) {
      return
    }
    if (this.reading) {
      this.queuedRead = true
      return
    }
    if (this.readRetryTimer) {
      clearTimeout(this.readRetryTimer)
      this.readRetryTimer = null
    }
    this.reading = true
    const params =
      this.epoch !== null && this.revision !== null && this.connectionEpoch === connEpoch
        ? { epoch: this.epoch, sinceRevision: this.revision }
        : {}

    void (async () => {
      let failed = false
      try {
        const outcome = await readEndpointActivityMarks(this.client, params)
        if (this.disposed) {
          return
        }
        if (outcome.kind === 'unsupported') {
          this.unsupportedEpoch = connEpoch
          return
        }
        if (outcome.kind === 'failed') {
          failed = true
          return
        }
        if (outcome.kind === 'ok') {
          this.epoch = outcome.epoch
          this.revision = outcome.revision
          this.connectionEpoch = connEpoch
          this.hasSnapshot = true
          if (outcome.patch) {
            const merged = mergeRemoteActivityMarksPatch({
              currentMarks: this.marksByWireKey,
              reset: outcome.patch.reset,
              rawPatch: outcome.patch.marks,
              isWireKeyQueued: (key) => this.isWireKeyQueued(key)
            })
            if (merged.deferredReRead) {
              this.connectionEpoch = null
            }
            this.marksByWireKey = merged.marksByWireKey
            this.callbacks.onMarksUpdated(this, outcome.patch.reset)
          }
        }
      } finally {
        this.reading = false
      }

      if (this.disposed) {
        return
      }
      if (this.queuedRead) {
        this.queuedRead = false
        this.read(0)
        return
      }
      const delay = failed ? RETRY_DELAYS_MS[attempt] : undefined
      if (delay !== undefined) {
        this.readRetryTimer = setTimeout(() => {
          this.readRetryTimer = null
          this.read(attempt + 1)
        }, delay)
      }
    })()
  }

  dispose(): void {
    this.disposed = true
    this.stopEvents?.()
    this.stopEvents = null
    this.stopState?.()
    this.stopState = null
    for (const timer of [this.sendTimer, this.retryTimer, this.readRetryTimer]) {
      if (timer) {
        clearTimeout(timer)
      }
    }
    this.sendTimer = null
    this.retryTimer = null
    this.readRetryTimer = null
    if (this.changeTimer) {
      clearTimeout(this.changeTimer.timer)
      this.changeTimer = null
    }
  }

  private noteMarksChanged(): void {
    const now = Date.now()
    if (this.changeTimer) {
      clearTimeout(this.changeTimer.timer)
    }
    const firstAt = this.changeTimer?.firstAt ?? now
    const delay = Math.max(0, Math.min(CHANGE_DEBOUNCE_MS, firstAt + CHANGE_MAX_WAIT_MS - now))
    this.changeTimer = {
      firstAt,
      timer: setTimeout(() => {
        this.changeTimer = null
        this.read()
      }, delay)
    }
  }

  private flush(): void {
    if (this.disposed || this.inFlightPatch !== null || this.client.getState() !== 'connected') {
      return
    }
    const connEpoch = hostConnectionEpoch(this.client)
    if (this.unsupportedEpoch !== null && this.unsupportedEpoch === connEpoch) {
      this.pendingPatch = {}
      this.pendingAckMarks = {}
      return
    }
    const completionChanges = this.pendingPatch
    const ackChanges = this.pendingAckMarks
    if (Object.keys(completionChanges).length === 0) {
      return
    }
    this.pendingPatch = {}
    this.pendingAckMarks = {}
    this.inFlightPatch = completionChanges

    void (async () => {
      const outcome = await writeEndpointActivityMarks(this.client, completionChanges, ackChanges)
      if (this.disposed) {
        return
      }
      const sent = this.inFlightPatch ?? {}
      this.inFlightPatch = null
      if (outcome.empty) {
        return
      }
      if (outcome.hitUnsupported) {
        this.unsupportedEpoch = connEpoch
        this.callbacks.onWriteSettled(this, sent, true)
        return
      }
      if (outcome.hadTransportFailure) {
        for (const [wireKey, value] of Object.entries(outcome.failedKeys)) {
          if (!Object.hasOwn(this.pendingPatch, wireKey)) {
            this.pendingPatch[wireKey] = value
          }
        }
        const delay = RETRY_DELAYS_MS[Math.min(this.retryAttempt, RETRY_DELAYS_MS.length - 1)]
        this.retryAttempt += 1
        if (this.client.getState() === 'connected') {
          this.retryTimer = setTimeout(() => {
            this.retryTimer = null
            this.flush()
          }, delay)
        }
        return
      }
      this.retryAttempt = 0
      this.callbacks.onWriteSettled(this, sent, false)
      if (Object.keys(this.pendingPatch).length > 0) {
        this.scheduleFlush(SEND_DEBOUNCE_MS)
      } else {
        this.read()
      }
    })()
  }
}
