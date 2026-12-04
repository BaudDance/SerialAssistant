import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { SerialctlError } from './session.js'

export const PROTOCOL = 1
export const MAX_REQUEST = 32 * 1024
const MAX_RESPONSE = 8 * 1024 * 1024

export function getIpc() {
  if (process.platform !== 'win32')
    throw new SerialctlError('UNSUPPORTED_PLATFORM', 'This release supports Windows serial sessions')
  const location = process.env.SERIALCTL_STATE_DIR || join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'BaudDance', 'serialctl')
  if (!isAbsolute(location))
    throw new SerialctlError('INVALID_STATE_DIR', 'SERIALCTL_STATE_DIR must be absolute')
  const dir = resolve(location)
  const key = createHash('sha256').update(dir.toLowerCase()).digest('hex').slice(0, 32)
  return { dir, tokenPath: join(dir, 'token'), endpoint: `\\\\.\\pipe\\bauddance-serialctl-${key}` }
}

export async function request(ipc, operation, args = {}, timeout = 8000) {
  const token = await readFile(ipc.tokenPath, 'utf8')
  return new Promise((resolve, reject) => {
    const connection = createConnection(ipc.endpoint)
    const timer = setTimeout(() => connection.destroy(new SerialctlError('IPC_TIMEOUT', 'Timed out waiting for the serialctl daemon')), timeout)
    const chunks = []
    let size = 0
    connection.once('connect', () => connection.write(`${JSON.stringify({ token, protocol: PROTOCOL, operation, args })}\n`))
    connection.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_RESPONSE) {
        connection.destroy(new SerialctlError('IPC_RESPONSE_LIMIT', 'Daemon response exceeded the size limit'))
        return
      }
      chunks.push(chunk)
    })
    connection.once('error', reject)
    connection.once('close', (hadError) => {
      clearTimeout(timer)
      if (hadError)
        return
      try {
        const response = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (response.error) {
          const { code, message, details } = response.error
          throw new SerialctlError(code, message, details)
        }
        resolve(response.result)
      }
      catch (error) {
        reject(error instanceof SerialctlError ? error : new SerialctlError('IPC_RESPONSE', 'The daemon closed without a complete response'))
      }
    })
  })
}

export function daemonUnavailable(error) {
  return ['ENOENT', 'ECONNREFUSED', 'ECONNRESET', 'DAEMON_NOT_READY'].includes(error.code)
}

export async function ensureDaemon(ipc) {
  try {
    await request(ipc, 'ping', {}, 1500)
    return
  }
  catch (error) {
    if (!daemonUnavailable(error) && error.code !== 'ACCESS_DENIED')
      throw error
  }

  let spawnError
  let starting
  let attempts = 0
  const deadline = performance.now() + 5000
  while (performance.now() < deadline) {
    if (spawnError)
      break
    if (!starting && attempts < 3) {
      attempts++
      starting = spawn(process.execPath, [fileURLToPath(new URL('./daemon.js', import.meta.url))], {
        detached: true,
        windowsHide: true,
        stdio: 'ignore',
      })
      starting.once('error', (error) => {
        spawnError = error
      })
      starting.once('exit', () => {
        starting = undefined
      })
      starting.unref()
    }
    try {
      await request(ipc, 'ping', {}, 500)
      return
    }
    catch (error) {
      if (!daemonUnavailable(error) && !['ACCESS_DENIED', 'IPC_TIMEOUT'].includes(error.code))
        throw error
    }
    await delay(50)
  }
  throw new SerialctlError('DAEMON_START_FAILED', spawnError?.message || `Daemon did not become ready. See ${join(ipc.dir, 'daemon.log')} if available.`)
}
