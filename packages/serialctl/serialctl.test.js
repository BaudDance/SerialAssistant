import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
// This workspace package uses the Node runner to exercise the installed CLI entry point.
// eslint-disable-next-line test/no-import-node-test
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { SerialPortMock } from 'serialport'
import { runDaemon } from './daemon.js'
import { request } from './ipc.js'

const exec = promisify(execFile)
const cli = fileURLToPath(new URL('./cli.js', import.meta.url))
const windows = { skip: process.platform !== 'win32' }

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'serialctl-test-'))
  const env = { ...process.env, SERIALCTL_STATE_DIR: dir }
  const call = async (args, cwd = dir) => {
    try {
      const { stdout, stderr } = await exec(process.execPath, [cli, ...args, '--json'], { env, cwd, windowsHide: true })
      assert.equal(stderr, '')
      return JSON.parse(stdout)
    }
    catch (error) {
      if (error.stdout)
        return { ...JSON.parse(error.stdout), exitCode: error.code }
      throw error
    }
  }
  t.after(async () => {
    await call(['daemon', 'stop'])
    await rm(dir, { recursive: true, force: true })
  })
  return { dir, call, env }
}

test('concurrent first calls share the daemon and report serial open errors', windows, async (t) => {
  const { call } = await fixture(t)
  assert.deepEqual(await call(['daemon', 'status']), { running: false })
  const commands = Array.from({ length: 5 }, () => call(['session', 'open', '--port', 'COM99999']))
  const results = await Promise.all(commands)
  for (const result of results) {
    assert.equal(result.exitCode, 1)
    assert.equal(result.error.code, 'OPEN_FAILED')
  }
  const first = await call(['daemon', 'status'])
  assert.ok(first.pid > 0)
  assert.deepEqual(await call(['daemon', 'status'], tmpdir()), first)
  assert.deepEqual(await call(['daemon', 'stop']), { stopped: true })
  const restarted = await call(['session', 'open', '--port', 'COM99999'])
  assert.equal(restarted.error.code, 'OPEN_FAILED')
  assert.notEqual((await call(['daemon', 'status'])).pid, first.pid)
})

test('session survives CLI exits and captures split responses and timed samples', windows, async (t) => {
  const { dir, call, env } = await fixture(t)
  const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', `import {getIpc} from './ipc.js'; console.log(JSON.stringify(getIpc()))`], { cwd: fileURLToPath(new URL('.', import.meta.url)), env, windowsHide: true })
  const ipc = JSON.parse(stdout)
  const path = 'COM77'
  SerialPortMock.binding.createPort(path)
  let device
  class Device extends SerialPortMock {
    constructor(options) {
      super(options)
      device = this
    }

    write(bytes, callback) {
      const command = bytes.toString()
      if (command === 'VERSION\r\n') {
        this.port.emitData(Buffer.from('VER'))
        setTimeout(() => this.port.emitData(Buffer.from('SION=1')), 20)
      }
      if (command === 'STEP') {
        this.port.emitData(Buffer.from('0,0'))
        setTimeout(() => this.port.emitData(Buffer.from('1,25')), 20)
      }
      if (command === 'DISCONNECT') {
        this.port.emitData(Buffer.from('last sample'))
        setTimeout(() => this.close(), 20)
      }
      return super.write(bytes, callback)
    }
  }
  await runDaemon(ipc, Device)
  const { sessionId } = await call(['session', 'open', '--port', path])
  assert.match(sessionId, /^[\da-f-]{36}$/)
  try {
    const reused = await call(['session', 'open', '--port', path], tmpdir())
    assert.equal(reused.sessionId, sessionId)
    const conflict = await call(['session', 'open', '--port', path, '--baud', '115200'])
    assert.equal(conflict.error.code, 'PORT_IN_USE')
    const transaction = await call(['transact', '--session', sessionId, '--text', 'VERSION', '--eol', 'crlf', '--match', 'VERSION=1'])
    assert.deepEqual(transaction.events.map(event => Buffer.from(event.bytes, 'base64').toString()), ['VERSION\r\n', 'VER', 'SION=1'])
    assert.deepEqual(transaction.match, { firstSequence: 2, lastSequence: 3 })
    const timeout = await call(['wait', '--session', sessionId, '--after', '3', '--match', 'VERSION', '--timeout', '15ms'])
    assert.equal(timeout.error.code, 'TIMEOUT')
    assert.equal(timeout.exitCode, 3)
    const activity = await request(ipc, 'activity')
    assert.deepEqual(activity.filter(entry => entry.direction).map(entry => [
      entry.direction,
      entry.port,
      Buffer.from(entry.bytes, 'base64').toString(),
    ]), [['tx', path, 'VERSION\r\n'], ['rx', path, 'VER'], ['rx', path, 'SION=1']])
    assert.ok(activity.some(entry => entry.operation === 'transact' && entry.status === 'completed'))
    assert.ok(activity.some(entry => entry.operation === 'wait' && entry.status === 'failed' && entry.code === 'TIMEOUT'))
    const out = join(dir, `${randomUUID()}.ndjson`)
    const capture = await call(['capture', '--session', sessionId, '--duration', '120ms', '--text', 'STEP', '--out', out])
    assert.equal(capture.eventCount, 3)
    const [meta, ...samples] = (await readFile(out, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.equal(meta.missingEvents, 0)
    assert.deepEqual(samples.map(event => Buffer.from(event.bytes, 'base64').toString()), ['STEP', '0,0', '1,25'])
    const read = await call(['read', '--session', sessionId, '--after', '3', '--direction', 'rx'])
    assert.deepEqual(read.events.map(event => event.sequence), [5, 6])
    const rejectedCapture = await call(['capture', '--session', sessionId, '--duration', '120ms', '--text', 'STEP', '--out', out])
    assert.equal(rejectedCapture.error.code, 'CAPTURE_OUTPUT')
    assert.equal((await call(['session', 'list']))[0].cursor, 6)

    const follow = exec(process.execPath, [cli, 'follow', '--session', sessionId, '--after', '6', '--direction', 'rx', '--duration', '1s'], { env, cwd: dir, windowsHide: true })
    const triggered = await call(['capture', '--session', sessionId, '--after', '5', '--duration', '50ms', '--text', 'STEP', '--trigger', '0,01,25', '--out', join(dir, 'triggered.ndjson')])
    assert.deepEqual(triggered.trigger, { firstSequence: 8, lastSequence: 9 })
    assert.equal(triggered.stoppedBy, 'duration')
    assert.equal(triggered.eventCount, 4)
    const { stdout: streamed } = await follow
    assert.deepEqual(streamed.trim().split('\n').map(line => JSON.parse(line).sequence), [8, 9])

    const missingTrigger = join(dir, 'timeout.ndjson')
    const noMatch = await call(['capture', '--session', sessionId, '--duration', '50ms', '--trigger', '1,25', '--trigger-timeout', '20ms', '--out', missingTrigger])
    assert.equal(noMatch.error.code, 'TIMEOUT')
    await assert.rejects(readFile(missingTrigger), { code: 'ENOENT' })

    device.emit('data', Buffer.alloc(1024 * 4097))
    const { stdout: withGap } = await exec(process.execPath, [cli, 'follow', '--session', sessionId, '--direction', 'tx', '--duration', '100ms'], { env, cwd: dir, windowsHide: true })
    assert.deepEqual(JSON.parse(withGap), { type: 'gap', missingEvents: 10, cursor: 10 })

    const workflow = join(dir, 'workflow.json')
    const send = { command: 'send', options: { text: 'VERSION', eol: 'crlf' } }
    const wait = { command: 'wait', options: { match: 'VERSION=1' } }
    const run = ['run', '--session', sessionId, '--file', workflow]
    const statusBefore = (await call(['session', 'list']))[0].cursor
    await writeFile(workflow, JSON.stringify({ version: 1, steps: [send, { command: 'wait', options: { match: false } }] }))
    assert.equal((await call(run)).error.code, 'INVALID_ARGUMENT')
    assert.equal((await call(['session', 'list']))[0].cursor, statusBefore)
    await writeFile(workflow, JSON.stringify({ version: 1, steps: [send, wait, { command: 'capture', options: { text: 'STEP', trigger: '1,25', duration: '50ms', out: 'workflow.ndjson' } }] }))
    const replayed = await call(run)
    assert.deepEqual(replayed.completed.map(step => step.command), ['send', 'wait', 'capture'])
    assert.equal(replayed.completed[1].lastSequence, statusBefore + 3)
    assert.equal(replayed.completed[2].eventCount, 3)
    await writeFile(workflow, JSON.stringify({ version: 1, steps: [send, { command: 'wait', options: { match: 'ABSENT', timeout: '60ms' } }, send] }))
    const stopped = await call(run)
    assert.equal(stopped.error.code, 'TIMEOUT')
    assert.equal(stopped.error.details.step, 2)
    assert.equal(stopped.error.details.completed.length, 1)
    assert.equal((await call(['session', 'list']))[0].cursor, replayed.cursor + 3)

    const partial = await call(['capture', '--session', sessionId, '--duration', '5s', '--text', 'DISCONNECT', '--out', join(dir, 'partial.ndjson')])
    assert.equal(partial.stoppedBy, 'disconnected')
    assert.equal(partial.eventCount, 2)
  }
  finally {
    await call(['session', 'close', '--session', sessionId])
  }
  const activity = await request(ipc, 'activity')
  assert.equal(activity.length, 250)
  assert.equal(activity.at(-1).operation, 'session close')
  assert.equal(activity.at(-1).status, 'completed')
})
