#!/usr/bin/env node
import { Buffer } from 'node:buffer'
import { open, readFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { daemonUnavailable, ensureDaemon, getIpc, request } from './ipc.js'
import { SerialctlError } from './session.js'

const commands = {
  'ports': '',
  'session open': 'port baud data-bits stop-bits parity flow-control',
  'session list': '',
  'session close': 'session',
  'read': 'session after limit direction',
  'follow': 'session after limit direction duration',
  'send': 'session text hex eol',
  'wait': 'session after match match-hex timeout',
  'transact': 'session text hex eol match match-hex timeout',
  'capture': 'session after duration text hex eol trigger trigger-hex trigger-timeout out',
  'run': 'session file',
  'daemon status': '',
  'daemon stop': '',
}

const help = `Usage: serialctl <command> [options]

  ports
  session open --port COM5 [--baud 9600] [--data-bits 8] [--stop-bits 1]
               [--parity none] [--flow-control none]
  session list
  session close --session ID
  read --session ID [--after 0] [--limit 100] [--direction rx|tx]
  follow --session ID [--after 0] [--limit 100] [--direction rx|tx] [--duration 30s]
  send --session ID (--text TEXT | --hex HEX) [--eol none|lf|cr|crlf]
  wait --session ID [--after 0] (--match TEXT | --match-hex HEX) [--timeout 3s]
  transact --session ID (--text TEXT | --hex HEX) [--eol none|lf|cr|crlf]
           (--match TEXT | --match-hex HEX) [--timeout 3s]
  capture --session ID --duration 10s --out run.ndjson [--after CURSOR]
          [--text TEXT | --hex HEX] [--eol none|lf|cr|crlf]
          [--trigger TEXT | --trigger-hex HEX] [--trigger-timeout 10s]
  run --session ID --file workflow.json
  daemon status
  daemon stop

Use --json for machine-readable output. Follow always writes NDJSON.
Text options use UTF-8. Durations accept ms or s.`

function invalid(message) {
  throw new SerialctlError('INVALID_ARGUMENT', message)
}

function required(values, name) {
  return values[name] || invalid(`--${name} is required`)
}

function integer(name, value, min, max) {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max)
    invalid(`--${name} must be an integer between ${min} and ${max}`)
  return Number(value)
}

function choice(name, value, allowed) {
  if (!allowed.includes(value))
    invalid(`--${name} must be one of ${allowed.join(', ')}`)
  return value
}

function duration(name, value, max) {
  const parts = /^(\d+)(ms|s)?$/.exec(value)
  const ms = parts ? Number(parts[1]) * (parts[2] === 's' ? 1000 : 1) : 0
  if (ms < 1 || ms > max)
    invalid(`--${name} must be between 1ms and ${max}ms`)
  return ms
}

function payload(values, textName, hexName, optional = false) {
  const input = values[textName]
  const hex = values[hexName]
  if (input === undefined && hex === undefined && optional && (textName !== 'text' || values.eol === undefined))
    return undefined
  if ((input === undefined) === (hex === undefined))
    invalid(`Specify exactly one of --${textName} and --${hexName}`)
  if (hex !== undefined) {
    if (values.eol !== undefined && textName === 'text')
      invalid('--eol requires --text')
    const compact = hex.replace(/\s/g, '')
    if (!/^(?:[\da-f]{2})+$/i.test(compact) || compact.length > 8192)
      invalid(`--${hexName} requires 1 to 4096 complete hex bytes`)
    return compact
  }
  const endings = { none: '', lf: '\n', cr: '\r', crlf: '\r\n' }
  const ending = textName === 'text' ? endings[choice('eol', values.eol ?? 'none', Object.keys(endings))] : ''
  const bytes = Buffer.from(input + ending)
  if (!bytes.length || bytes.length > 4096)
    invalid(`--${textName} requires 1 to 4096 bytes`)
  return bytes.toString('hex')
}

function getArguments(command, values) {
  if (command === 'session open') {
    const port = required(values, 'port').toUpperCase()
    if (!/^COM[1-9]\d*$/.test(port))
      invalid('--port must be a COM port such as COM5')
    return {
      port,
      baudRate: integer('baud', values.baud ?? '9600', 1, 4000000),
      dataBits: integer('data-bits', values['data-bits'] ?? '8', 5, 8),
      stopBits: Number(choice('stop-bits', values['stop-bits'] ?? '1', ['1', '1.5', '2'])),
      parity: choice('parity', values.parity ?? 'none', ['none', 'even', 'odd', 'mark', 'space']),
      rtscts: choice('flow-control', values['flow-control'] ?? 'none', ['none', 'hardware']) === 'hardware',
    }
  }

  const args = {}
  if (commands[command].split(' ').includes('session'))
    args.sessionId = required(values, 'session')
  if (values.after !== undefined || ['read', 'follow', 'wait'].includes(command))
    args.after = integer('after', values.after ?? '0', 0, Number.MAX_SAFE_INTEGER)
  if (['read', 'follow'].includes(command)) {
    args.limit = integer('limit', values.limit ?? '100', 1, 1000)
    if (values.direction !== undefined)
      args.direction = choice('direction', values.direction, ['rx', 'tx'])
  }
  if (['send', 'transact', 'capture'].includes(command))
    args.hex = payload(values, 'text', 'hex', command === 'capture')
  if (['wait', 'transact'].includes(command)) {
    args.match = payload(values, 'match', 'match-hex')
    args.timeout = duration('timeout', values.timeout ?? '3s', 300000)
  }
  if (command === 'capture') {
    args.duration = duration('duration', required(values, 'duration'), 300000)
    args.trigger = payload(values, 'trigger', 'trigger-hex', true)
    if (args.trigger)
      args.triggerTimeout = duration('trigger-timeout', values['trigger-timeout'] ?? '10s', 300000)
    else if (values['trigger-timeout'] !== undefined)
      invalid('--trigger-timeout requires --trigger or --trigger-hex')
  }
  if (command === 'follow' && values.duration !== undefined)
    args.duration = duration('duration', values.duration, 300000)
  return args
}

async function follow(ipc, args) {
  const { duration, ...options } = args
  const deadline = duration === undefined ? Infinity : performance.now() + duration
  let cursor = options.after
  const write = record => new Promise((resolve, reject) => {
    process.stdout.write(`${JSON.stringify(record)}\n`, error => error ? reject(error) : resolve())
  })
  const onOutputError = () => {} // The write callback handles failures, including a closed pipe.
  process.stdout.on('error', onOutputError)
  try {
    while (performance.now() < deadline) {
      const waitMs = Math.max(1, Math.min(5000, Math.ceil(deadline - performance.now())))
      const result = await request(ipc, 'follow', { ...options, after: cursor, waitMs }, waitMs + 5000)
      if (result.missingEvents)
        await write({ type: 'gap', missingEvents: result.missingEvents, cursor: cursor + result.missingEvents })
      for (const event of result.events)
        await write({ type: 'event', ...event })
      cursor = result.cursor
      if (result.state !== 'open') {
        await write({ type: 'status', state: result.state, cursor })
        return
      }
    }
  }
  catch (error) {
    if (error.code !== 'EPIPE' || error.syscall !== 'write')
      throw error
  }
  finally {
    process.stdout.off('error', onOutputError)
  }
}

async function capture(ipc, args, output) {
  let file
  try {
    file = await open(output, 'wx')
  }
  catch (error) {
    throw new SerialctlError('CAPTURE_OUTPUT', error.message, { code: error.code })
  }
  let result
  try {
    const operation = args.trigger ? 'capture triggered' : 'capture'
    result = await request(ipc, operation, args, args.duration + (args.triggerTimeout ?? 0) + 12000)
  }
  catch (error) {
    await file.close().catch(() => {})
    await unlink(output).catch(() => {})
    throw error
  }
  const { events, ...metadata } = result
  const lines = [JSON.stringify({ type: 'capture', version: 1, ...metadata }), ...events.map(event => JSON.stringify(event))]
  try {
    await file.writeFile(`${lines.join('\n')}\n`)
    return { ...metadata, output, eventCount: events.length }
  }
  catch (error) {
    throw new SerialctlError('CAPTURE_OUTPUT', error.message, { code: error.code })
  }
  finally {
    await file.close()
  }
}

async function replay(ipc, sessionId, file) {
  let workflow
  try {
    workflow = JSON.parse(await readFile(file, 'utf8'))
  }
  catch (error) {
    if (error instanceof SyntaxError)
      invalid(`Invalid workflow JSON: ${error.message}`)
    throw new SerialctlError('WORKFLOW_FILE', error.message, { code: error.code })
  }
  if (workflow?.version !== 1 || !Array.isArray(workflow.steps) || workflow.steps.length < 1 || workflow.steps.length > 100)
    invalid('A workflow requires version 1 and 1 to 100 steps')

  const outputs = new Set()
  const steps = workflow.steps.map((step, index) => {
    try {
      const { command, options } = step ?? {}
      if (!['send', 'wait', 'transact', 'capture'].includes(command))
        invalid('Expected send, wait, transact, or capture')
      if (!options || typeof options !== 'object' || Array.isArray(options))
        invalid('Expected an options object')
      const allowed = commands[command].split(' ').filter(name => !['session', 'after'].includes(name))
      for (const [name, value] of Object.entries(options)) {
        if (!allowed.includes(name) || typeof value !== 'string')
          invalid(`Unexpected option or non-string value: ${name}`)
      }
      const args = getArguments(command, { ...options, session: sessionId })
      const output = command === 'capture' ? resolve(required(options, 'out')) : undefined
      if (output !== undefined) {
        const key = output.toLowerCase()
        if (outputs.has(key))
          invalid('Duplicate capture output path')
        outputs.add(key)
      }
      return { command, args, output, step: index + 1 }
    }
    catch (error) {
      throw new SerialctlError('INVALID_ARGUMENT', `Workflow step ${index + 1}: ${error.message}`)
    }
  })

  const sessions = await request(ipc, 'session list')
  const session = sessions.find(entry => entry.sessionId === sessionId)
  if (!session || session.state !== 'open')
    throw new SerialctlError('SESSION_DISCONNECTED', 'Workflow requires an open session')
  let cursor = session.cursor
  const completed = []
  for (const { command, args, output, step } of steps) {
    try {
      if (command === 'wait' || command === 'capture')
        args.after = cursor
      const result = output === undefined
        ? await request(ipc, command, args, (args.timeout ?? 0) + 12000)
        : await capture(ipc, args, output)
      if (command === 'send')
        cursor = result.firstSequence - 1 // The next wait can see replies received before the write callback.
      else
        cursor = result.cursor ?? result.lastSequence
      const { events, ...evidence } = result
      completed.push({ step, command, ...evidence, ...(events && { eventCount: events.length }) })
      if (result.missingEvents || (result.state && result.state !== 'open'))
        throw new SerialctlError('INCOMPLETE_EVIDENCE', 'The workflow lost data or the device disconnected')
    }
    catch (error) {
      throw new SerialctlError(error.code || 'WORKFLOW_FAILED', `Workflow step ${step} (${command}): ${error.message}`, { step, cursor, completed, cause: error.details })
    }
  }
  return { sessionId, cursor, completed }
}

async function run(argv) {
  if (!argv.length || argv.includes('--help') || argv[0] === '-h') {
    console.log(help)
    return
  }
  const [first, second] = argv.filter(arg => arg !== '--json')
  const command = ['session', 'daemon'].includes(first) ? `${first} ${second}` : first
  if (!Object.hasOwn(commands, command))
    invalid('Unknown command. See serialctl --help.')

  // Parse the original arguments so a missing option value is still detected.
  const tokens = [...argv]
  for (const part of command.split(' '))
    tokens.splice(tokens.indexOf(part), 1)
  const options = Object.fromEntries(commands[command].split(' ').filter(Boolean).map(name => [name, { type: 'string' }]))
  const { values } = parseArgs({ args: tokens, options: { ...options, json: { type: 'boolean' } } })
  const args = getArguments(command, values)
  const ipc = getIpc()
  if (command === 'ports') {
    const { SerialPort } = await import('serialport')
    return SerialPort.list()
  }
  if (command === 'session open')
    await ensureDaemon(ipc)
  const output = command === 'capture' ? required(values, 'out') : undefined
  const operation = command === 'daemon status' ? 'ping' : command
  try {
    if (command === 'follow')
      return await follow(ipc, args)
    if (command === 'run')
      return await replay(ipc, args.sessionId, required(values, 'file'))
    if (output !== undefined)
      return await capture(ipc, args, output)
    const timeout = args.timeout || args.duration || 0
    return await request(ipc, operation, args, timeout + 12000)
  }
  catch (error) {
    if (daemonUnavailable(error)) {
      if (command === 'daemon status' || command === 'daemon stop')
        return { running: false }
      throw new SerialctlError('DAEMON_UNAVAILABLE', 'No running daemon. Open a new session with serialctl session open.')
    }
    throw error
  }
}

const argv = process.argv.slice(2)
const json = argv.includes('--json')
run(argv).then((result) => {
  if (result !== undefined)
    console.log(JSON.stringify(result, null, json ? 0 : 2))
}).catch((error) => {
  const code = error.code?.startsWith('ERR_PARSE_ARGS') ? 'INVALID_ARGUMENT' : error.code || 'COMMAND_FAILED'
  if (json)
    console.log(JSON.stringify({ error: { code, message: error.message, details: error.details } }))
  else
    console.error(`${code}: ${error.message}`)
  process.exitCode = code === 'INVALID_ARGUMENT' ? 2 : code === 'TIMEOUT' ? 3 : 1
})
