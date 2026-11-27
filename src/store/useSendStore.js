import { createGlobalState, useMagicKeys } from '@vueuse/core'
import { computed, inject, nextTick, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { dialogKeys, useDialog } from '@/components/Dialog/composable'
import { useCheckDigit } from '@/composables/useCheckDigit/useCheckDigit'
import { useDataCode } from '@/composables/useDataCode/useDataCode'

import { useRecordStore } from '@/store/useRecordStore'
import { useSerialStore } from '@/store/useSerialStore'
import { useSettingStore } from '@/store/useSettingStore'

import {
  createFilePayload,
  FILE_RECORD_DISPLAY,
  FILE_SEND_CHUNK_SIZE,
  fileMetaFromPayload,
  LARGE_FILE_WARNING_SIZE,
} from '@/utils/filePayload'
import { getOS } from '@/utils/os'
import { quickInputContentError } from '@/utils/quickInputConfig'
import { formatTextForSend, STANDARD_LINE_ENDINGS } from './lineEndingFormat'
import { useLineEndingStore } from './useLineEndingStore'

export const useSendStore = createGlobalState(() => {
  const { sendHex: serialSendHex } = inject('serial')
  const { sendHex: bleSendHex } = inject('ble')
  const {
    records,
    addRecord,
    getRecordPayload,
    getRecentWriteRecords,
    getRecentWriteRecordSummaries,
  } = useRecordStore()
  const { open: openDialog } = useDialog()
  const { deviceType } = useSettingStore()
  const { enabledLineEndings, sendLineEnding, sendLineEndingId, autoAppendLineEnding } = useLineEndingStore()
  const { sendType } = useSerialStore()
  const { checkAlgorithm, checkAlgorithms } = useCheckDigit()

  const {
    bufferToString,
    decStringToBuffer,
    hexStringToBuffer,
    stringToBuffer,
    stringToHexString,
    isHexString,
    bufferToHexFormat,
  } = useDataCode()

  const isAutoSending = ref(false)

  const sendData = ref('')
  const draftLineEnding = ref(null)
  const selectedFilePayload = ref(null)
  const textDraftBeforeFile = ref('')
  const fileSendProgress = ref(0)
  const isFileSending = ref(false)
  const isQuickSending = ref(false)
  const isSending = ref(false)
  const historyDraftSnapshot = ref(null)
  const historyIndex = ref(-1) // -1表示当前输入，0及以上表示历史记录索引

  const draftFormat = computed(() => {
    const format = draftLineEnding.value?.format
    if (!format)
      return sendLineEnding.value
    return enabledLineEndings.value.find(option => option.sequence === format.sequence) ?? format
  })

  const draftLineEndingOptions = computed(() => {
    const enabled = enabledLineEndings.value
    return enabled.some(option => option.id === draftFormat.value.id) ? enabled : [...enabled, draftFormat.value]
  })

  const draftSendLineEndingId = computed({
    get: () => draftFormat.value.id,
    set(id) {
      if (!draftLineEnding.value) {
        sendLineEndingId.value = id
        return
      }
      const format = draftLineEndingOptions.value.find(option => option.id === id)
      if (format)
        draftLineEnding.value.format = format
    },
  })

  const draftAutoAppendLineEnding = computed({
    get: () => draftLineEnding.value?.autoAppend ?? autoAppendLineEnding.value,
    set(value) {
      if (draftLineEnding.value)
        draftLineEnding.value.autoAppend = value
      else
        autoAppendLineEnding.value = value
    },
  })

  const hasSelectedFile = computed(() => !!selectedFilePayload.value)
  const canSend = computed(() => {
    if (isQuickSending.value || isSending.value)
      return false
    if (hasSelectedFile.value)
      return deviceType.value === 'serial' && !isFileSending.value && !isAutoSending.value
    return sendData.value.length > 0 && !isAutoSending.value
  })

  const checkDigit = computed(() => {
    if (!checkAlgorithm.value || sendType.value !== 'hex')
      return undefined
    if (sendData.value.length === 0)
      return [0x00]
    return checkAlgorithms.value.find(item => item.name === checkAlgorithm.value)?.algorithm(
      hexStringToBuffer(sendData.value.replaceAll(' ', '')),
    )
  })

  const sendBuffer = computed(() => {
    if (sendType.value === 'hex') {
      if (checkDigit.value) {
        return Uint8Array.from([
          ...hexStringToBuffer(sendData.value.replaceAll(' ', '')),
          ...checkDigit.value,
        ])
      }
      return hexStringToBuffer(sendData.value.replaceAll(' ', ''))
    }
    else if (sendType.value === 'ascii') {
      return stringToBuffer(formatTextForSend(sendData.value, draftFormat.value.sequence, draftAutoAppendLineEnding.value))
    }
    else {
      console.log('dec', decStringToBuffer(sendData.value.replaceAll(' ', '')))
      return decStringToBuffer(sendData.value.replaceAll(' ', ''))
    }
  })

  const checkDigitHexFormat = computed(() => {
    if (!checkAlgorithm.value)
      return undefined
    return bufferToHexFormat(checkDigit.value)
  })

  async function sendHex(data) {
    if (deviceType.value === 'serial') {
      await serialSendHex(data)
    }
    else {
      await bleSendHex(data)
    }
  }

  async function sendFileChunks(data) {
    if (deviceType.value !== 'serial')
      throw new Error('BLE 暂不支持文件发送')

    if (data.byteLength === 0) {
      fileSendProgress.value = 100
      return
    }

    for (let offset = 0; offset < data.byteLength; offset += FILE_SEND_CHUNK_SIZE) {
      const end = Math.min(offset + FILE_SEND_CHUNK_SIZE, data.byteLength)
      await serialSendHex(data.subarray(offset, end))
      fileSendProgress.value = Math.round((end / data.byteLength) * 100)
    }
  }

  function clearSelectedFilePayload({ restoreText = true } = {}) {
    selectedFilePayload.value = null
    fileSendProgress.value = 0
    if (restoreText)
      sendData.value = textDraftBeforeFile.value
    textDraftBeforeFile.value = ''
  }

  async function sendFile() {
    const payload = selectedFilePayload.value
    if (!payload)
      return

    isFileSending.value = true
    fileSendProgress.value = 0
    try {
      await sendFileChunks(payload.data)
      try {
        await addRecord({
          type: 'write',
          data: payload.data,
          time: new Date(),
          display: FILE_RECORD_DISPLAY,
          fileMeta: fileMetaFromPayload(payload),
        })
      }
      catch (error) {
        console.error('保存文件发送记录失败:', error)
        toast.error('文件发送成功，但记录保存失败')
      }

      try {
        await refreshSendHistory()
      }
      catch (error) {
        console.warn('刷新发送历史失败:', error)
      }
      clearSelectedFilePayload()
      resetHistoryIndex()
    }
    catch (error) {
      console.error('文件发送失败:', error)
      toast.error(error?.message || '文件发送失败')
      throw error
    }
    finally {
      isFileSending.value = false
      fileSendProgress.value = selectedFilePayload.value ? fileSendProgress.value : 0
    }
  }

  async function readFileBytes(file) {
    if (typeof file.arrayBuffer === 'function')
      return new Uint8Array(await file.arrayBuffer())
    return new Uint8Array(await new Response(file).arrayBuffer())
  }

  async function send() {
    if (isQuickSending.value || isSending.value)
      return
    isSending.value = true
    try {
      if (selectedFilePayload.value) {
        await sendFile()
        return
      }

      const data = sendBuffer.value
      const display = sendType.value
      await sendHex(data)
      await addRecord({ type: 'write', data, time: new Date(), display })
      await refreshSendHistory()
    }
    finally {
      isSending.value = false
    }
  }

  // 直接构造发送数据，不切换主输入框状态，也不触碰已选择的文件。
  async function sendQuickInput(item) {
    if (item.fillOnly)
      throw new Error('此命令需要补充参数，请先填入发送框')
    if (item.transport === 'serial' && deviceType.value !== 'serial')
      throw new Error('此命令仅支持 UART 串口，请先切换到串口通道')
    if (isQuickSending.value || isSending.value || isFileSending.value || isAutoSending.value)
      throw new Error('其他发送正在进行，请稍后再试')
    const error = quickInputContentError(item)
    if (error)
      throw new Error(error)

    let data
    if (item.isHex) {
      data = hexStringToBuffer(item.content.replace(/\s/g, ''))
      const algorithm = checkAlgorithms.value.find(entry => entry.name === checkAlgorithm.value)
      if (algorithm)
        data = Uint8Array.from([...data, ...algorithm.algorithm(data)])
    }
    else {
      const endings = { none: '', ...STANDARD_LINE_ENDINGS }
      const text = Object.hasOwn(endings, item.lineEnding)
        ? item.content + endings[item.lineEnding]
        : formatTextForSend(item.content, sendLineEnding.value.sequence, autoAppendLineEnding.value)
      data = stringToBuffer(text)
    }

    isQuickSending.value = true
    try {
      await sendHex(data)
      try {
        await addRecord({ type: 'write', data, time: new Date(), display: item.isHex ? 'hex' : 'ascii' })
        await refreshSendHistory()
      }
      catch (error) {
        console.error('保存快捷发送记录失败:', error)
        toast.error('命令发送成功，但记录保存失败')
      }
    }
    finally {
      isQuickSending.value = false
    }
  }

  async function fillQuickInput(item) {
    if (item.transport === 'serial' && deviceType.value !== 'serial')
      throw new Error('此命令仅支持 UART 串口，请先切换到串口通道')
    if (isSending.value || isFileSending.value || isAutoSending.value || isQuickSending.value)
      throw new Error('请先停止当前发送')
    selectedFilePayload.value = null
    textDraftBeforeFile.value = ''
    fileSendProgress.value = 0
    resetHistoryIndex()
    sendType.value = item.isHex ? 'hex' : 'ascii'
    // 等待格式切换的 watcher 完成，避免把新填入的 HEX 再编码一次。
    await nextTick()
    draftLineEnding.value = null
    if (!item.isHex && item.lineEnding === 'none') {
      draftLineEnding.value = { format: null, autoAppend: false }
    }
    else if (!item.isHex && Object.hasOwn(STANDARD_LINE_ENDINGS, item.lineEnding)) {
      draftLineEnding.value = {
        format: {
          id: 'quick-input-line-ending',
          name: item.lineEnding,
          sequence: STANDARD_LINE_ENDINGS[item.lineEnding],
        },
        autoAppend: true,
      }
    }
    sendData.value = item.content
  }

  async function selectFile(file) {
    if (!file)
      return
    if (deviceType.value !== 'serial') {
      toast.warning('BLE 暂不支持文件发送')
      return
    }

    resetHistoryIndex()
    if (!selectedFilePayload.value)
      textDraftBeforeFile.value = sendData.value

    const data = await readFileBytes(file)
    selectedFilePayload.value = createFilePayload({ file, data })
    sendData.value = ''
    fileSendProgress.value = 0

    if (file.size > LARGE_FILE_WARNING_SIZE)
      toast.warning('文件较大，发送和查看可能耗时')
  }

  function removeSelectedFile() {
    resetHistoryIndex()
    clearSelectedFilePayload()
  }

  function openSelectedFilePreview() {
    if (!selectedFilePayload.value)
      return
    openDialog(dialogKeys.filePreview, selectedFilePayload.value)
  }
  watch(sendType, (value) => {
    if (selectedFilePayload.value)
      return
    if (!sendData.value)
      return
    if (value === 'hex') {
    // 若为普通字符串,先取编码,然后转换为hex格式
      if (!isHexString(sendData.value)) {
        sendData.value = stringToHexString(sendData.value)
      }
    }
  })

  const workerSendHistory = ref([])
  const sendHistory = computed(() => {
    if (getRecentWriteRecordSummaries || getRecentWriteRecords)
      return workerSendHistory.value
    return records.value.filter(item => item.type === 'write')
  })

  async function refreshSendHistory() {
    if (getRecentWriteRecordSummaries) {
      workerSendHistory.value = await getRecentWriteRecordSummaries(100)
      return
    }
    if (!getRecentWriteRecords)
      return
    workerSendHistory.value = await getRecentWriteRecords(100)
  }

  function onInput() {
    // 当用户手动输入时，重置历史索引
    resetHistoryIndex()
    if (!sendData.value)
      draftLineEnding.value = null

    if (sendType.value === 'hex') {
      sendData.value = sendData.value
        .replace(/([^0-9a-f ])/i, '')
        .toUpperCase()
    }
    else if (sendType.value === 'dec') {
      sendData.value = sendData.value
        .replace(/(\D)/, '')
    }
  }

  function clear() {
    if (selectedFilePayload.value) {
      clearSelectedFilePayload()
      return
    }
    draftLineEnding.value = null
    sendData.value = ''
  }

  function isSendShortcutBlocked() {
    return document.querySelector('[role="dialog"], [role="alertdialog"]')
      || document.activeElement?.closest('[role="menu"], [aria-haspopup="menu"]')
  }

  const keys = useMagicKeys({
    passive: false,
    onEventFired(e) {
      if (isSendShortcutBlocked() || e.isComposing || e.keyCode === 229)
        return
      if (e.ctrlKey && e.key === 's' && e.type === 'keydown')
        e.preventDefault()
      if (e.metaKey && e.key === 's' && e.type === 'keydown')
        e.preventDefault()
      if (e.key === 'Enter' && e.shiftKey && e.type === 'keydown') {
        e.preventDefault()
      }
    },
  })

  // 根据操作系统选择合适的快捷键
  const isMac = (getOS() === 'MacOS' || getOS() === 'iOS')
  const shiftEnter = keys['Shift+Enter']
  const saveKey = isMac ? keys['Cmd+S'] : keys['Ctrl+S']

  const up = keys.Up
  const down = keys.Down

  if (shiftEnter) {
    watch(shiftEnter, (v) => {
      if (v && canSend.value && !isSendShortcutBlocked()) {
        console.log('shift+Enter have been pressed')
        send()
      }
    })
  }

  if (saveKey) {
    watch(saveKey, (v) => {
      if (v && !isSendShortcutBlocked()) {
        console.log('Ctrl + S have been pressed')
        reformat()
      }
    })
  }

  if (up) {
    watch(up, (v) => {
      if (v && !isSendShortcutBlocked()) {
        console.log('Up have been pressed')
        navigateHistory('up')
      }
    })
  }
  if (down) {
    watch(down, (v) => {
      if (v && !isSendShortcutBlocked()) {
        console.log('Down have been pressed')
        navigateHistory('down')
      }
    })
  }

  function reformat() {
    if (sendType.value === 'hex') {
      reformatHex()
    }
  }

  function reformatHex() {
    if (sendData.value.length === 0)
      return
    let data = sendData.value
    // 首先使用空格分割 并去掉空字符串
    data = data.split(' ').filter(item => item)
    // 在长度为奇数的字符串的最后一位前补0
    data = data.map((item) => {
      if (item.length % 2 === 1) {
      // 最后一位前补0
        return `${item.slice(0, item.length - 1)}0${item.slice(item.length - 1)}`
      }
      return item
    })
    // 将数组转换为字符串
    data = data.join('')
    // 将字符串按照每两个字符分割
    data = data.match(/.{1,2}/g)
    // 将数组转换为字符串
    data = data.join(' ')
    sendData.value = data
  }

  function createDraftSnapshot() {
    if (selectedFilePayload.value) {
      return {
        type: FILE_RECORD_DISPLAY,
        payload: createFilePayload({
          data: selectedFilePayload.value.data,
          fileMeta: fileMetaFromPayload(selectedFilePayload.value),
        }),
        textDraftBeforeFile: textDraftBeforeFile.value,
        lineEnding: draftLineEnding.value,
      }
    }

    return {
      type: 'text',
      sendData: sendData.value,
      textDraftBeforeFile: textDraftBeforeFile.value,
      lineEnding: draftLineEnding.value,
    }
  }

  function restoreDraftSnapshot(snapshot) {
    draftLineEnding.value = snapshot?.lineEnding ?? null
    if (snapshot?.type === FILE_RECORD_DISPLAY) {
      selectedFilePayload.value = snapshot.payload
      textDraftBeforeFile.value = snapshot.textDraftBeforeFile || ''
      sendData.value = ''
      fileSendProgress.value = 0
      return
    }

    selectedFilePayload.value = null
    textDraftBeforeFile.value = ''
    fileSendProgress.value = 0
    sendData.value = snapshot?.sendData || ''
  }

  function applyPayloadRecord(payloadRecord) {
    if (!payloadRecord)
      return
    const recordData = payloadRecord.data || new Uint8Array(payloadRecord.dataBuffer || [])

    if (payloadRecord.display === FILE_RECORD_DISPLAY) {
      selectedFilePayload.value = createFilePayload({
        data: recordData,
        fileMeta: payloadRecord.fileMeta || {
          name: payloadRecord.text,
          size: payloadRecord.byteLength,
        },
      })
      textDraftBeforeFile.value = historyDraftSnapshot.value?.type === 'text'
        ? historyDraftSnapshot.value.sendData
        : ''
      sendData.value = ''
      fileSendProgress.value = 0
      return
    }

    selectedFilePayload.value = null
    textDraftBeforeFile.value = ''
    draftLineEnding.value = null

    if (payloadRecord.display === 'hex') {
      sendData.value = bufferToHexFormat(recordData)
    }
    else if (payloadRecord.display === 'ascii') {
      sendData.value = bufferToString(recordData)
    }
    else {
      sendData.value = Array.from(recordData).join(' ')
    }
  }

  function applyHistoryRecord(record) {
    if (!record)
      return undefined

    if (record.data || record.dataBuffer) {
      applyPayloadRecord(record)
      return undefined
    }

    if (!record.id || !getRecordPayload) {
      applyPayloadRecord(record)
      return undefined
    }

    return getRecordPayload(record.id).then(applyPayloadRecord)
  }

  async function navigateHistory(direction) {
    if (getRecentWriteRecordSummaries || getRecentWriteRecords)
      await refreshSendHistory()
    const history = sendHistory.value
    console.log('History length:', history.length)
    if (history.length === 0)
      return

    const oldIndex = historyIndex.value
    if (oldIndex === -1 && direction === 'up')
      historyDraftSnapshot.value = createDraftSnapshot()

    if (direction === 'up') {
      // 向上导航到更早的历史记录
      if (historyIndex.value < history.length - 1) {
        historyIndex.value++
      }
      else if (historyIndex.value === -1) {
        // 从当前输入状态开始，显示最新的历史记录
        historyIndex.value = 0
      }
    }
    else if (direction === 'down') {
      // 向下导航到更新的历史记录
      if (historyIndex.value > 0) {
        historyIndex.value--
      }
      else if (historyIndex.value === 0) {
        // 回到当前输入状态
        historyIndex.value = -1
      }
    }

    console.log('History index changed from', oldIndex, 'to', historyIndex.value)

    if (oldIndex === -1 && historyIndex.value === -1)
      return

    if (historyIndex.value === -1) {
      restoreDraftSnapshot(historyDraftSnapshot.value)
      historyDraftSnapshot.value = null
    }
    else {
      const record = history[history.length - 1 - historyIndex.value]
      console.log('Selected record:', record)
      const pendingApply = applyHistoryRecord(record)
      if (pendingApply)
        await pendingApply
    }
  }

  // 当用户手动输入时，重置历史索引
  function resetHistoryIndex() {
    historyIndex.value = -1
    historyDraftSnapshot.value = null
  }

  return {
    isAutoSending,
    isFileSending,
    isQuickSending,
    isSending,
    fileSendProgress,
    selectedFilePayload,
    hasSelectedFile,
    canSend,
    sendData,
    draftLineEndingOptions,
    draftSendLineEndingId,
    draftAutoAppendLineEnding,
    clear,
    sendHistory,
    onInput,
    sendBuffer,
    send,
    sendQuickInput,
    fillQuickInput,
    selectFile,
    removeSelectedFile,
    openSelectedFilePreview,
    sendType,
    checkAlgorithm,
    checkAlgorithms,
    checkDigitHexFormat,
    reformat,
    resetHistoryIndex,
    historyIndex,
    navigateHistory,
  }
})
