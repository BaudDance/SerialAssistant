import { Buffer } from 'node:buffer'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { SerialPort } from 'serialport'
import { getIpc, MAX_REQUEST, PROTOCOL } from './ipc.js'
import { createSessions, SerialctlError } from './session.js'

const observedOperations = new Set(['session open', 'session close', 'send', 'wait', 'transact', 'capture', 'capture triggered'])

export async function runDaemon(ipc, Port = SerialPort) {
  const activity = []
  let activityId = 0
  function record(entry) {
    activity.push({ id: ++activityId, time: new Date().toISOString(), ...entry })
    if (activity.length > 250)
      activity.shift()
  }
  const sessions = createSessions(Port, (port, { direction, time, bytes, byteLength }) => {
    record({ port, direction, time, bytes, byteLength })
  })
  const token = randomBytes(32).toString('hex')
  let ready = false
  let stopping = false

  async function dispatch(request, signal, stop) {
    if (!ready)
      throw new SerialctlError('DAEMON_NOT_READY', 'Daemon is starting')
    const presented = Buffer.from(typeof request.token === 'string' ? request.token : '')
    if (presented.length !== token.length || !timingSafeEqual(presented, Buffer.from(token)))
      throw new SerialctlError('ACCESS_DENIED', 'Daemon credentials did not match')
    if (request.protocol !== PROTOCOL)
      throw new SerialctlError('IPC_VERSION', 'The running daemon uses a different protocol version')
    if (request.operation === 'ping')
      return { pid: process.pid }
    if (request.operation === 'daemon stop') {
      if (sessions.size)
        throw new SerialctlError('ACTIVE_SESSIONS', 'Close all sessions before stopping the daemon')
      stopping = true
      stop()
      return { stopped: true }
    }
    if (stopping)
      throw new SerialctlError('DAEMON_STOPPING', 'Daemon is shutting down')
    const { operation, args } = request
    if (operation === 'activity')
      return activity
    if (!observedOperations.has(operation))
      return sessions.dispatch(operation, args, signal)

    const port = args.port ?? sessions.portFor(args.sessionId)
    record({ operation, port, status: 'started' })
    try {
      const result = await sessions.dispatch(operation, args, signal)
      record({ operation, port, status: 'completed' })
      return result
    }
    catch (error) {
      record({ operation, port, status: 'failed', code: error.code })
      throw error
    }
  }

  const server = createServer((socket) => {
    const abort = new AbortController()
    socket.on('error', () => {})
    socket.on('close', () => abort.abort())
    socket.setTimeout(3000, () => socket.destroy())
    let input = ''
    socket.setEncoding('utf8')
    socket.on('data', receive)

    async function receive(chunk) {
      input += chunk
      if (Buffer.byteLength(input) > MAX_REQUEST) {
        socket.destroy()
        return
      }
      const newline = input.indexOf('\n')
      if (newline === -1)
        return
      socket.off('data', receive)
      socket.setTimeout(0)
      let response
      try {
        const result = await dispatch(JSON.parse(input.slice(0, newline)), abort.signal, () => server.close())
        response = { result }
      }
      catch (error) {
        response = { error: { code: error.code || 'DAEMON_ERROR', message: error.message, details: error.details } }
      }
      socket.end(JSON.stringify(response))
    }
  })

  await mkdir(ipc.dir, { recursive: true, mode: 0o700 })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(ipc.endpoint, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const temporary = `${ipc.tokenPath}.${process.pid}`
  try {
    await writeFile(temporary, token, { mode: 0o600, flag: 'wx' })
    await rename(temporary, ipc.tokenPath)
    ready = true
  }
  catch (error) {
    server.close()
    await rm(temporary, { force: true })
    throw error
  }
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ipc = getIpc()
  runDaemon(ipc).catch((error) => {
    if (error.code !== 'EADDRINUSE') {
      appendFileSync(join(ipc.dir, 'daemon.log'), `${new Date().toISOString()} ${error.stack}\n`)
      process.exitCode = 1
    }
  })
}
