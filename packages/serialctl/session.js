import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'

const MAX_EVENTS = 4096
const BYTE_CHUNK = 1024

export class SerialctlError extends Error {
  constructor(code, message, details) {
    super(message)
    this.code = code
    this.details = details
  }
}

class Session {
  id = randomUUID()
  sequence = 0
  journal = []
  updates = new EventEmitter().setMaxListeners(0)
  state = 'opening'
  writes = Promise.resolve()
  closed = false
  pendingWrites = 0

  constructor(port, settings, onData) {
    this.port = port
    this.settings = settings
    this.onData = onData
    this.startedAt = new Date().toISOString()
    port.on('data', data => this.record('rx', data))
    port.on('error', error => this.end(error.message))
    port.on('close', error => this.end(error?.message))
  }

  info() {
    return { sessionId: this.id, ...this.settings, startedAt: this.startedAt, state: this.state, cursor: this.sequence, error: this.error }
  }

  end(message) {
    if (this.state === 'closed' || this.state === 'disconnected')
      return
    this.state = 'disconnected'
    this.error = message
    this.updates.emit('change')
  }

  record(direction, bytes) {
    for (let offset = 0; offset < bytes.length; offset += BYTE_CHUNK) {
      const chunk = bytes.subarray(offset, offset + BYTE_CHUNK)
      const sequence = ++this.sequence
      const event = {
        sequence,
        direction,
        time: new Date().toISOString(),
        monotonicNs: process.hrtime.bigint().toString(),
        bytes: chunk.toString('base64'),
        byteLength: chunk.length,
      }
      this.journal[(sequence - 1) % MAX_EVENTS] = event
      this.onData?.(this.settings.port, event)
    }
    this.updates.emit('change')
  }

  read({ after, limit = 100, direction, through = this.sequence }) {
    const first = Math.max(1, this.sequence - MAX_EVENTS + 1)
    const missingEvents = Math.max(0, Math.min(first - 1, through) - after)
    if (after > this.sequence)
      throw new SerialctlError('INVALID_CURSOR', 'Cursor is ahead of the session')
    const events = []
    let cursor = Math.max(after, Math.min(first - 1, through))
    while (cursor < through && events.length < limit) {
      const event = this.journal[cursor++ % MAX_EVENTS]
      if (!direction || event.direction === direction)
        events.push(event)
    }
    return { events, cursor, missingEvents, state: this.state }
  }

  assertOpen() {
    if (this.state !== 'open' || this.closed)
      throw new SerialctlError('SESSION_DISCONNECTED', this.error || 'Session is closed or disconnected')
  }

  async follow(args, signal) {
    const deadline = AbortSignal.timeout(args.waitMs)
    const waiting = AbortSignal.any([deadline, signal])
    for (;;) {
      signal.throwIfAborted()
      const result = this.read(args)
      if (result.events.length || result.missingEvents || result.state !== 'open' || deadline.aborted)
        return result
      args = { ...args, after: result.cursor }
      try {
        await once(this.updates, 'change', { signal: waiting })
      }
      catch (error) {
        if (!deadline.aborted || signal.aborted)
          throw error
      }
    }
  }

  async wait({ after, match, timeout }, signal) {
    const needle = Buffer.from(match, 'hex')
    const deadline = AbortSignal.timeout(timeout)
    const waiting = AbortSignal.any([deadline, signal])
    let cursor = after
    let tail = Buffer.alloc(0)
    let tailSequence = []
    try {
      for (;;) {
        waiting.throwIfAborted()
        const result = this.read({ after: cursor, limit: MAX_EVENTS, direction: 'rx' })
        if (result.missingEvents)
          throw new SerialctlError('DATA_LOST', 'Events needed for matching have been overwritten', { cursor: result.cursor, missingEvents: result.missingEvents })
        for (const event of result.events) {
          const data = Buffer.concat([tail, Buffer.from(event.bytes, 'base64')])
          const offset = data.indexOf(needle)
          if (offset >= 0)
            return { firstSequence: tailSequence[offset] ?? event.sequence, lastSequence: event.sequence }
          const keepFrom = Math.max(0, data.length - needle.length + 1)
          tailSequence = Array.from({ length: data.length - keepFrom }, (_, index) => tailSequence[keepFrom + index] ?? event.sequence)
          tail = data.subarray(keepFrom)
        }
        cursor = result.cursor
        this.assertOpen()
        await once(this.updates, 'change', { signal: waiting })
      }
    }
    catch (error) {
      if (deadline.aborted && !signal.aborted)
        throw new SerialctlError('TIMEOUT', 'Response condition timed out', { after, cursor })
      throw error
    }
  }

  queueWrite(action) {
    if (this.pendingWrites >= 32)
      throw new SerialctlError('BUSY', 'Too many pending writes for this session')
    this.pendingWrites++
    const result = this.writes.then(action).finally(() => this.pendingWrites--)
    this.writes = result.catch(() => {})
    return result
  }

  write(hex, signal) {
    signal.throwIfAborted()
    this.assertOpen()
    const bytes = Buffer.from(hex, 'hex')
    return new Promise((resolve, reject) => {
      const firstSequence = this.sequence + 1
      // Record the attempt before a fast device can return bytes. The RPC reports write errors separately.
      this.record('tx', bytes)
      const lastSequence = this.sequence
      const timer = setTimeout(() => {
        this.end('Serial write did not complete')
        reject(new SerialctlError('WRITE_TIMEOUT', this.error, { firstSequence, lastSequence }))
      }, 5000)
      this.port.write(bytes, (error) => {
        clearTimeout(timer)
        if (error) {
          this.record('tx_error', Buffer.from(error.message))
          reject(new SerialctlError('WRITE_FAILED', error.message, { firstSequence, lastSequence }))
        }
        else {
          resolve({ firstSequence, lastSequence })
        }
      })
    })
  }

  transact(args, signal) {
    return this.queueWrite(async () => {
      const after = this.sequence
      const waiter = new AbortController()
      const response = this.wait({ ...args, after }, AbortSignal.any([signal, waiter.signal]))
      response.catch(() => {})
      try {
        const sent = await this.write(args.hex, signal)
        const match = await response
        return { sent, match, ...this.read({ after, through: match.lastSequence, limit: MAX_EVENTS }) }
      }
      finally {
        waiter.abort()
      }
    })
  }

  async capture({ after, duration, hex, trigger, triggerTimeout }, signal) {
    const capture = new AbortController()
    const active = AbortSignal.any([signal, capture.signal])
    const arm = async () => {
      signal.throwIfAborted()
      this.assertOpen()
      const cursor = after ?? this.sequence
      this.read({ after: cursor, limit: 0 })
      const startedAt = new Date().toISOString()
      const ready = trigger
        ? this.wait({ after: this.sequence, match: trigger, timeout: triggerTimeout }, active).then(match => ({ match, done: this.captureWindow(duration, active) }))
        : Promise.resolve({ done: this.captureWindow(duration, active) })
      ready.catch(() => {})
      const sent = hex ? await this.write(hex, active) : undefined
      return { cursor, startedAt, sent, ...await ready }
    }
    try {
      const { cursor, startedAt, sent, match, done } = await (hex ? this.queueWrite(arm) : arm())
      const { through, finishedAt, stoppedBy } = await done
      return { session: this.info(), startedAt, finishedAt, stoppedBy, trigger: match, sent, ...this.read({ after: cursor, through, limit: MAX_EVENTS }) }
    }
    finally {
      capture.abort()
    }
  }

  captureWindow(duration, signal) {
    const disconnected = new AbortController()
    const onChange = () => {
      if (this.state !== 'open')
        disconnected.abort()
    }
    this.updates.on('change', onChange)
    onChange()
    const window = delay(duration, undefined, { signal: AbortSignal.any([signal, disconnected.signal]) }).then(
      () => ({ through: this.sequence, finishedAt: new Date().toISOString(), stoppedBy: 'duration' }),
      (error) => {
        if (signal.aborted || !disconnected.signal.aborted)
          throw error
        return { through: this.sequence, finishedAt: new Date().toISOString(), stoppedBy: this.state }
      },
    ).finally(() => this.updates.off('change', onChange))
    window.catch(() => {})
    return window
  }
}

export function createSessions(SerialPort, onData) {
  const sessions = new Map()

  async function open(settings) {
    const { port: path, ...options } = settings
    const existing = [...sessions.values()].find(session => session.settings.port === path)
    if (existing) {
      if (!existing.closed && JSON.stringify(existing.settings) === JSON.stringify(settings)) {
        if (existing.state === 'opening')
          return existing.opening
        if (existing.state === 'open')
          return existing.info()
      }
      throw new SerialctlError('PORT_IN_USE', 'Port already has a session. Close it before changing settings or reopening.')
    }
    if (sessions.size >= 32)
      throw new SerialctlError('BUSY', 'Close an existing session before opening another')
    const port = new SerialPort({ ...options, path, autoOpen: false })
    const session = new Session(port, settings, onData)
    sessions.set(session.id, session)
    session.opening = new Promise((resolve, reject) => port.open(error => error ? reject(error) : resolve())).then(() => {
      session.state = 'open'
      return session.info()
    }).catch((error) => {
      sessions.delete(session.id)
      const busy = /access denied|resource busy|cannot lock|permission denied|being used/i.test(error.message)
      throw new SerialctlError(busy ? 'PORT_UNAVAILABLE' : 'OPEN_FAILED', error.message)
    })
    return session.opening
  }

  async function close(session) {
    if (session.closed || session.state === 'opening')
      throw new SerialctlError('BUSY', 'Session is opening or closing')
    session.closed = true
    try {
      if (session.port.isOpen)
        await new Promise((resolve, reject) => session.port.close(error => error ? reject(error) : resolve()))
      session.state = 'closed'
      session.updates.emit('change')
      sessions.delete(session.id)
      return session.info()
    }
    catch (error) {
      session.closed = false
      throw new SerialctlError('CLOSE_FAILED', error.message)
    }
  }

  return {
    get size() { return sessions.size },
    portFor(sessionId) { return sessions.get(sessionId)?.settings.port },
    async dispatch(operation, args, signal) {
      if (operation === 'session open')
        return open(args)
      if (operation === 'session list')
        return [...sessions.values()].map(session => session.info())
      const session = sessions.get(args.sessionId)
      if (!session)
        throw new SerialctlError('SESSION_NOT_FOUND', 'Session was not found. Open a new session or use session list.')
      switch (operation) {
        case 'session close': return close(session)
        case 'read': return session.read(args)
        case 'follow': return session.follow(args, signal)
        case 'wait': return session.wait(args, signal)
        case 'send': return session.queueWrite(() => session.write(args.hex, signal))
        case 'transact': return session.transact(args, signal)
        case 'capture triggered':
        case 'capture': return session.capture(args, signal)
        default: throw new SerialctlError('INVALID_COMMAND', 'Unknown operation')
      }
    },
  }
}
