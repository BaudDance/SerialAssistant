import { useLocalStorage } from '@vueuse/core'
import { computed } from 'vue'
import { generateUUID } from '@/utils/uuid'
import { STANDARD_LINE_ENDINGS } from './lineEndingFormat'

function createInitialConfig() {
  const options = Object.entries(STANDARD_LINE_ENDINGS).map(([id, sequence]) => ({
    id,
    name: id,
    sequence,
    enabled: id !== 'CR',
  }))
  const initial = { options, sendId: 'CRLF', terminalId: 'LF', autoAppend: false }

  try {
    const storage = globalThis.localStorage
    const oldMode = storage?.getItem('LineEnding:Mode')
    const oldTerminal = storage?.getItem('Terminal:EnterMode')
    let oldSend = options.find(option => option.id === oldMode)
    if (oldMode === '自定义') {
      const sequence = storage.getItem('LineEnding:Self')
      if (sequence) {
        oldSend = options.find(option => option.sequence === sequence)
        if (!oldSend) {
          oldSend = { id: 'legacy-custom', name: '自定义', sequence, enabled: true }
          options.push(oldSend)
        }
      }
    }

    if (oldSend) {
      oldSend.enabled = true
      initial.sendId = oldSend.id
      initial.autoAppend = true
    }
    const terminal = options.find(option => option.id === oldTerminal)
    if (terminal) {
      terminal.enabled = true
      initial.terminalId = terminal.id
    }
  }
  catch {
    // 本地存储不可用时采用新配置的默认值。
  }
  return initial
}

function isLineEnding(option) {
  return option
    && typeof option.id === 'string' && option.id.length > 0
    && typeof option.name === 'string' && option.name.length > 0
    && typeof option.sequence === 'string' && option.sequence.length > 0
    && typeof option.enabled === 'boolean'
}

function resolveLineEnding(enabled, id) {
  return enabled.find(option => option.id === id)
    ?? enabled.find(option => option.sequence === STANDARD_LINE_ENDINGS.LF)
    ?? enabled[0]
}

const initialConfig = createInitialConfig()
const config = useLocalStorage('LineEnding:Config', initialConfig, {
  listenToStorageChanges: false,
  flush: 'sync',
})
const savedOptions = config.value?.options
if (!Array.isArray(savedOptions) || !savedOptions.every(isLineEnding) || !savedOptions.some(option => option.enabled))
  config.value = initialConfig

const lineEndings = computed(() => config.value.options)
const enabledLineEndings = computed(() => lineEndings.value.filter(option => option.enabled))
const sendLineEnding = computed(() => resolveLineEnding(enabledLineEndings.value, config.value.sendId))
const terminalLineEnding = computed(() => resolveLineEnding(enabledLineEndings.value, config.value.terminalId))

function setSelectedLineEnding(key, id) {
  if (enabledLineEndings.value.some(option => option.id === id))
    config.value = { ...config.value, [key]: id }
}

const sendLineEndingId = computed({
  get: () => sendLineEnding.value.id,
  set: id => setSelectedLineEnding('sendId', id),
})
const terminalLineEndingId = computed({
  get: () => terminalLineEnding.value.id,
  set: id => setSelectedLineEnding('terminalId', id),
})
const autoAppendLineEnding = computed({
  get: () => config.value.autoAppend === true,
  set: autoAppend => config.value = { ...config.value, autoAppend },
})

function replaceLineEndings(options) {
  const enabled = options.filter(option => option.enabled)
  if (!enabled.length)
    return false
  config.value = {
    ...config.value,
    options,
    sendId: resolveLineEnding(enabled, config.value.sendId).id,
    terminalId: resolveLineEnding(enabled, config.value.terminalId).id,
  }
  return true
}

function addLineEnding(name, sequence) {
  const label = name.trim()
  if (!label || !sequence || lineEndings.value.some(option => option.sequence === sequence))
    return false
  return replaceLineEndings([...lineEndings.value, { id: generateUUID(), name: label, sequence, enabled: true }])
}

function setLineEndingEnabled(id, enabled) {
  return replaceLineEndings(lineEndings.value.map(option => option.id === id ? { ...option, enabled } : option))
}

function removeLineEnding(id) {
  return replaceLineEndings(lineEndings.value.filter(option => option.id !== id))
}

export function useLineEndingStore() {
  return {
    lineEndings,
    enabledLineEndings,
    sendLineEnding,
    sendLineEndingId,
    terminalLineEnding,
    terminalLineEndingId,
    autoAppendLineEnding,
    addLineEnding,
    setLineEndingEnabled,
    removeLineEnding,
  }
}
