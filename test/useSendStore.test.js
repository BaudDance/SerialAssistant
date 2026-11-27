import { useMagicKeys } from '@vueuse/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { useLineEndingStore } from '../src/store/useLineEndingStore.js'
import { useSendStore } from '../src/store/useSendStore.js'
import { useSettingStore } from '../src/store/useSettingStore.js'

const mockSerialSendHex = vi.hoisted(() => vi.fn())
const mockBleSendHex = vi.hoisted(() => vi.fn())
const mockAddRecord = vi.hoisted(() => vi.fn())
const mockGetRecordPayload = vi.hoisted(() => vi.fn())

// 创建全局的mock records
const mockRecords = ref([])

// Mock dependencies
vi.mock('@vueuse/core', () => ({
  createGlobalState: fn => fn,
  useMagicKeys: vi.fn(() => ({
    'Enter': ref(false),
    'Ctrl+S': ref(false),
    'Up': ref(false),
    'Down': ref(false),
  })),
}))

vi.mock('vue', async () => {
  const actual = await vi.importActual('vue')
  return {
    ...actual,
    inject: vi.fn(key => ({
      sendHex: key === 'serial' ? mockSerialSendHex : mockBleSendHex,
    })),
  }
})

vi.mock('@/composables/useCheckDigit/useCheckDigit', () => ({
  useCheckDigit: () => ({
    checkAlgorithm: ref(null),
    checkAlgorithms: ref([]),
  }),
}))

vi.mock('@/composables/useDataCode/useDataCode', () => ({
  useDataCode: () => ({
    bufferToString: vi.fn(value => new TextDecoder().decode(value)),
    decStringToBuffer: vi.fn(),
    hexStringToBuffer: vi.fn(value => Uint8Array.from(value.match(/.{2}/g).map(byte => Number.parseInt(byte, 16)))),
    stringToBuffer: vi.fn(value => new TextEncoder().encode(value)),
    stringToHexString: vi.fn(value => Array.from(new TextEncoder().encode(value), byte => byte.toString(16).padStart(2, '0')).join('')),
    isHexString: vi.fn(value => /^[\da-f]+$/i.test(value)),
    bufferToHexFormat: vi.fn(data => Array.from(data).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ')),
  }),
}))

vi.mock('@/store/useRecordStore', () => ({
  useRecordStore: () => ({
    records: mockRecords,
    addRecord: mockAddRecord,
    getRecordPayload: mockGetRecordPayload,
  }),
}))

vi.mock('@/store/useSerialStore', () => ({
  useSerialStore: () => ({
    sendType: ref('ascii'),
  }),
}))

vi.mock('@/store/useSettingStore', () => ({
  useSettingStore: vi.fn(() => ({
    deviceType: ref('serial'),
    sendHexInputMode: ref('space'),
  })),
}))

vi.mock('@/store/useLineEndingStore', () => ({
  useLineEndingStore: vi.fn(() => {
    const lf = { id: 'LF', name: 'LF', sequence: '\n' }
    const crlf = { id: 'CRLF', name: 'CRLF', sequence: '\r\n' }
    return {
      enabledLineEndings: ref([crlf, lf]),
      sendLineEnding: ref(crlf),
      sendLineEndingId: ref('CRLF'),
      autoAppendLineEnding: ref(false),
    }
  }),
}))

describe('useSendStore - 历史导航功能', () => {
  let store

  beforeEach(() => {
    // 重置所有mock
    vi.clearAllMocks()
    mockAddRecord.mockResolvedValue(undefined)
    mockSerialSendHex.mockResolvedValue(undefined)
    mockBleSendHex.mockResolvedValue(undefined)

    // 设置模拟的历史记录
    mockRecords.value = [
      {
        type: 'write',
        data: new Uint8Array([0x48, 0x65, 0x6C, 0x6C, 0x6F]), // "Hello"
        time: new Date('2025-01-01T10:00:00'),
        display: 'ascii',
      },
      {
        type: 'write',
        data: new Uint8Array([0x57, 0x6F, 0x72, 0x6C, 0x64]), // "World"
        time: new Date('2025-01-01T10:01:00'),
        display: 'ascii',
      },
      {
        type: 'write',
        data: new Uint8Array([0x01, 0x02, 0x03]),
        time: new Date('2025-01-01T10:02:00'),
        display: 'hex',
      },
    ]

    store = useSendStore()
  })

  describe('主发送的换行字节', () => {
    it('默认只发送输入内容，正文换行发出 CRLF', async () => {
      store.sendData.value = 'AT'
      await store.send()
      expect(new TextDecoder().decode(mockSerialSendHex.mock.lastCall[0])).toBe('AT')
      store.sendData.value = 'AT\n'
      await store.send()
      expect(new TextDecoder().decode(mockSerialSendHex.mock.lastCall[0])).toBe('AT\r\n')
    })

    it('转换正文换行，保留连续换行，自动补尾只补缺少的行尾', async () => {
      const settings = useLineEndingStore.mock.results.at(-1).value
      settings.sendLineEnding.value = settings.enabledLineEndings.value[0]
      store.sendData.value = 'AT\nAT\rAT\r\n'
      await store.send()
      settings.autoAppendLineEnding.value = true
      store.sendData.value = 'AT\n\n'
      await store.send()
      store.sendData.value = 'AT'
      await store.send()

      expect(mockSerialSendHex.mock.calls.map(([data]) => new TextDecoder().decode(data)))
        .toEqual(['AT\r\nAT\r\nAT\r\n', 'AT\r\n\r\n', 'AT\r\n'])
    })
  })

  it('菜单项获得焦点时方向键不切换发送历史', async () => {
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    const item = document.createElement('button')
    menu.append(item)
    document.body.append(menu)

    try {
      item.focus()
      store.sendData.value = '未发送的草稿'
      const { Up: up } = useMagicKeys.mock.results.at(-1).value
      up.value = true
      await nextTick()
      expect(store.sendData.value).toBe('未发送的草稿')
      expect(store.historyIndex.value).toBe(-1)
    }
    finally {
      menu.remove()
    }
  })

  describe('historyIndex 状态管理', () => {
    it('应该初始化 historyIndex 为 -1', () => {
      expect(store.historyIndex?.value || -1).toBe(-1)
    })

    it('resetHistoryIndex 应该将 historyIndex 重置为 -1', () => {
      // 模拟设置一个非-1的值
      if (store.historyIndex) {
        store.historyIndex.value = 2
      }

      store.resetHistoryIndex()
      expect(store.historyIndex?.value || -1).toBe(-1)
    })
  })

  describe('navigateHistory 函数', () => {
    beforeEach(() => {
      // 确保有历史记录
      mockRecords.value = [
        {
          type: 'write',
          data: new Uint8Array([0x48, 0x65, 0x6C, 0x6C, 0x6F]), // "Hello"
          time: new Date('2025-01-01T10:00:00'),
          display: 'ascii',
        },
        {
          type: 'write',
          data: new Uint8Array([0x57, 0x6F, 0x72, 0x6C, 0x64]), // "World"
          time: new Date('2025-01-01T10:01:00'),
          display: 'ascii',
        },
        {
          type: 'write',
          data: new Uint8Array([0x01, 0x02, 0x03]),
          time: new Date('2025-01-01T10:02:00'),
          display: 'hex',
        },
      ]
    })

    it('应该在没有历史记录时不执行任何操作', () => {
      mockRecords.value = []
      const initialSendData = store.sendData.value

      store.navigateHistory?.('up')
      expect(store.sendData.value).toBe(initialSendData)
    })

    it('按上键应该从当前输入状态(-1)跳转到最新历史记录(0)', () => {
      // 初始状态：historyIndex = -1
      store.resetHistoryIndex()

      store.navigateHistory?.('up')

      // 应该跳转到最新的历史记录（索引0，对应数组最后一个元素）
      expect(store.historyIndex?.value).toBe(0)
      // sendData应该被设置为最新历史记录的内容
      expect(store.sendData.value).toBe('01 02 03') // hex格式的最新记录
    })

    it('按上键应该向更早的历史记录导航', () => {
      // 设置为最新记录
      if (store.historyIndex) {
        store.historyIndex.value = 0
      }

      store.navigateHistory?.('up')

      expect(store.historyIndex?.value).toBe(1)
      expect(store.sendData.value).toBe('World') // 第二新的记录
    })

    it('按上键在最早记录时应该保持不变', () => {
      // 设置为最早记录
      if (store.historyIndex) {
        store.historyIndex.value = 2 // 最大索引
      }

      store.navigateHistory?.('up')

      expect(store.historyIndex?.value).toBe(2) // 应该保持不变
      expect(store.sendData.value).toBe('Hello') // 最早的记录
    })

    it('按下键应该向更新的历史记录导航', () => {
      // 设置为中间记录
      if (store.historyIndex) {
        store.historyIndex.value = 2
      }

      store.navigateHistory?.('down')

      expect(store.historyIndex?.value).toBe(1)
      expect(store.sendData.value).toBe('World')
    })

    it('按下键从最新记录(0)应该回到当前输入状态(-1)', () => {
      // 设置为最新记录
      if (store.historyIndex) {
        store.historyIndex.value = 0
      }

      store.navigateHistory?.('down')

      expect(store.historyIndex?.value).toBe(-1)
      expect(store.sendData.value).toBe('') // 应该清空输入
    })

    it('按下键在当前输入状态(-1)时应该保持不变', () => {
      // 确保在当前输入状态
      store.resetHistoryIndex()

      store.navigateHistory?.('down')

      expect(store.historyIndex?.value).toBe(-1)
      expect(store.sendData.value).toBe('') // 应该保持空
    })
  })

  describe('不同数据格式的历史记录处理', () => {
    beforeEach(() => {
      mockRecords.value = [
        {
          type: 'write',
          data: new Uint8Array([0x48, 0x65, 0x6C, 0x6C, 0x6F, 0x0D, 0x0A]), // "Hello\r\n"
          time: new Date('2025-01-01T10:00:00'),
          display: 'ascii',
        },
        {
          type: 'write',
          data: new Uint8Array([0x01, 0x02, 0x03, 0x04]),
          time: new Date('2025-01-01T10:01:00'),
          display: 'hex',
        },
        {
          type: 'write',
          data: new Uint8Array([10, 20, 30]),
          time: new Date('2025-01-01T10:02:00'),
          display: 'dec',
        },
      ]
    })

    it('应该正确处理最新的DEC格式历史记录', () => {
      // 从当前输入状态按上键，应该显示最新的记录（dec格式）
      store.navigateHistory?.('up')

      // 应该显示最新的dec格式记录
      expect(store.sendData.value).toBe('10 20 30')
    })

    it('应该正确处理HEX格式的历史记录', () => {
      // 先按上键到最新记录，再按上键到第二新的记录（hex格式）
      store.navigateHistory?.('up') // 到最新记录
      store.navigateHistory?.('up') // 到第二新记录

      // 应该显示hex格式记录
      expect(store.sendData.value).toBe('01 02 03 04')
    })

    it('应该正确处理最早的ASCII格式历史记录', () => {
      // 导航到最早的记录（Hello - ascii）
      store.navigateHistory?.('up') // 到最新记录
      store.navigateHistory?.('up') // 到第二新记录
      store.navigateHistory?.('up') // 到最早记录

      expect(store.sendData.value).toBe('Hello\r\n')
    })
  })

  describe('onInput 函数与历史索引重置', () => {
    it('onInput 应该重置历史索引', () => {
      // 设置一个非-1的历史索引
      if (store.historyIndex) {
        store.historyIndex.value = 2
      }

      store.onInput()

      expect(store.historyIndex?.value).toBe(-1)
    })

    it('onInput 应该在用户手动输入时重置历史导航状态', () => {
      // 模拟用户通过上键导航到历史记录
      store.navigateHistory?.('up')
      expect(store.historyIndex?.value).toBe(0)

      // 模拟用户手动输入
      store.onInput()

      // 历史索引应该被重置
      expect(store.historyIndex?.value).toBe(-1)
    })
  })

  describe('边界情况测试', () => {
    it('应该处理空的历史记录数组', () => {
      mockRecords.value = []

      store.navigateHistory?.('up')
      store.navigateHistory?.('down')

      expect(store.historyIndex?.value).toBe(-1)
      expect(store.sendData.value).toBe('')
    })

    it('应该处理只有一条历史记录的情况', () => {
      mockRecords.value = [
        {
          type: 'write',
          data: new Uint8Array([0x48, 0x65, 0x6C, 0x6C, 0x6F]),
          time: new Date(),
          display: 'ascii',
        },
      ]

      // 从当前输入状态按上键
      store.navigateHistory?.('up')
      expect(store.historyIndex?.value).toBe(0)
      expect(store.sendData.value).toBe('Hello')

      // 再按上键应该保持不变
      store.navigateHistory?.('up')
      expect(store.historyIndex?.value).toBe(0)

      // 按下键应该回到当前输入状态
      store.navigateHistory?.('down')
      expect(store.historyIndex?.value).toBe(-1)
      expect(store.sendData.value).toBe('')
    })

    it('应该处理无效的导航方向', () => {
      const initialIndex = store.historyIndex?.value || -1
      const initialSendData = store.sendData.value

      store.navigateHistory?.('invalid')

      expect(store.historyIndex?.value).toBe(initialIndex)
      expect(store.sendData.value).toBe(initialSendData)
    })
  })

  describe('文件发送和文件历史', () => {
    it('应该按原始字节分片发送文件并在成功后清空文件草稿', async () => {
      const bytes = new Uint8Array(16 * 1024 + 2)
      bytes[0] = 0x12
      bytes[16 * 1024] = 0x34
      bytes[16 * 1024 + 1] = 0x56
      const file = {
        name: 'firmware.bin',
        size: bytes.byteLength,
        type: 'application/octet-stream',
        lastModified: 123,
        arrayBuffer: vi.fn(() => Promise.resolve(bytes.buffer.slice(0))),
      }
      store.sendData.value = 'draft'

      await store.selectFile(file)
      expect(store.selectedFilePayload.value.name).toBe('firmware.bin')
      expect(store.sendData.value).toBe('')

      await store.send()

      expect(mockSerialSendHex).toHaveBeenCalledTimes(2)
      expect(mockSerialSendHex.mock.calls[0][0]).toHaveLength(16 * 1024)
      expect(Array.from(mockSerialSendHex.mock.calls[1][0])).toEqual([0x34, 0x56])
      expect(mockAddRecord).toHaveBeenCalledWith(expect.objectContaining({
        type: 'write',
        display: 'file',
        fileMeta: expect.objectContaining({
          name: 'firmware.bin',
          size: bytes.byteLength,
          type: 'application/octet-stream',
          lastModified: 123,
        }),
      }))
      expect(store.selectedFilePayload.value).toBeNull()
      expect(store.sendData.value).toBe('draft')
    })

    it('发送文件失败时应该保留文件草稿且不新增记录', async () => {
      mockSerialSendHex.mockRejectedValueOnce(new Error('write failed'))
      const bytes = new Uint8Array([0x01, 0x02])
      const file = {
        name: 'broken.bin',
        size: bytes.byteLength,
        type: '',
        lastModified: 0,
        arrayBuffer: vi.fn(() => Promise.resolve(bytes.buffer.slice(0))),
      }

      await store.selectFile(file)
      await expect(store.send()).rejects.toThrow('write failed')

      expect(store.selectedFilePayload.value.name).toBe('broken.bin')
      expect(mockAddRecord).not.toHaveBeenCalled()
    })

    it('上下键历史应该把文件记录恢复为文件卡片并在退出历史时恢复原草稿', async () => {
      mockRecords.value = [
        {
          type: 'write',
          data: new Uint8Array([0x01, 0x02, 0x03]),
          time: new Date(),
          display: 'file',
          fileMeta: {
            name: 'image.bmp',
            size: 3,
            type: 'image/bmp',
            lastModified: 456,
          },
        },
      ]
      store.sendData.value = 'AT'

      await store.navigateHistory?.('up')

      expect(store.historyIndex?.value).toBe(0)
      expect(store.sendData.value).toBe('')
      expect(store.selectedFilePayload.value).toMatchObject({
        name: 'image.bmp',
        size: 3,
        type: 'image/bmp',
        lastModified: 456,
      })
      expect(Array.from(store.selectedFilePayload.value.data)).toEqual([0x01, 0x02, 0x03])

      await store.navigateHistory?.('down')

      expect(store.historyIndex?.value).toBe(-1)
      expect(store.selectedFilePayload.value).toBeNull()
      expect(store.sendData.value).toBe('AT')
    })
  })

  describe('快捷命令发送', () => {
    it('uART 限制与参数模板在发送入口生效，BLE 通道也不允许填入串口命令', async () => {
      const settings = useSettingStore.mock.results.at(-1).value
      settings.deviceType.value = 'ble'
      await expect(store.sendQuickInput({ content: 'AT', transport: 'serial' })).rejects.toThrow('UART')
      await expect(store.fillQuickInput({ content: 'AT', transport: 'serial' })).rejects.toThrow('UART')
      settings.deviceType.value = 'serial'
      await expect(store.sendQuickInput({ content: 'AT+NAME=', transport: 'serial', fillOnly: true })).rejects.toThrow('补充参数')
      expect(mockSerialSendHex).not.toHaveBeenCalled()
      expect(mockBleSendHex).not.toHaveBeenCalled()
      expect(store.sendData.value).toBe('')
      await store.fillQuickInput({ content: 'AT+NAME=', isHex: false, transport: 'serial', lineEnding: 'CRLF', fillOnly: true })
      expect(store.sendData.value).toBe('AT+NAME=')
      expect(store.draftSendLineEndingId.value).toBe('CRLF')
      expect(store.draftAutoAppendLineEnding.value).toBe(true)
      expect(useLineEndingStore.mock.results.at(-1).value.autoAppendLineEnding.value).toBe(false)
    })

    it('主发送尚未完成时，快捷发送和填入也不会打断它', async () => {
      store.sendData.value = 'MAIN'
      let finishWrite
      mockSerialSendHex.mockImplementationOnce(() => new Promise(resolve => finishWrite = resolve))
      const sending = store.send()
      expect(store.isSending.value).toBe(true)
      await expect(store.sendQuickInput({ content: 'AT' })).rejects.toThrow('其他发送')
      await expect(store.fillQuickInput({ content: 'AT' })).rejects.toThrow('停止当前发送')
      expect(store.sendData.value).toBe('MAIN')
      finishWrite()
      await sending
      expect(store.isSending.value).toBe(false)
      expect(mockSerialSendHex).toHaveBeenCalledTimes(1)
    })

    it('直接发送使用独立字节，保留主输入草稿和格式', async () => {
      store.sendData.value = '尚未发送的草稿'
      await store.sendQuickInput({ content: '01\n0a FF', isHex: true })
      expect(Array.from(mockSerialSendHex.mock.calls[0][0])).toEqual([1, 10, 255])
      expect(store.sendData.value).toBe('尚未发送的草稿')
      expect(store.sendType.value).toBe('ascii')
      expect(mockAddRecord).toHaveBeenCalledWith(expect.objectContaining({ display: 'hex' }))
    })

    it('已选文件时也只发快捷命令，不发送或移除文件', async () => {
      await store.selectFile({ name: 'firmware.bin', size: 2, arrayBuffer: async () => new Uint8Array([9, 9]).buffer })
      const payload = store.selectedFilePayload.value
      await store.sendQuickInput({ content: 'AT', isHex: false, lineEnding: 'none' })
      expect(new TextDecoder().decode(mockSerialSendHex.mock.calls[0][0])).toBe('AT')
      expect(mockSerialSendHex).toHaveBeenCalledTimes(1)
      expect(store.selectedFilePayload.value).toBe(payload)
      expect(store.sendData.value).toBe('')
    })

    it('文本行尾可单条覆盖，跟随时使用当前设置，不更改主设置', async () => {
      const settings = useLineEndingStore.mock.results.at(-1).value
      settings.sendLineEnding.value = settings.enabledLineEndings.value[0]
      settings.autoAppendLineEnding.value = true
      await store.sendQuickInput({ content: 'A', isHex: false, lineEnding: 'LF' })
      await store.sendQuickInput({ content: 'B', isHex: false, lineEnding: 'inherit' })
      await store.sendQuickInput({ content: 'C', isHex: false, lineEnding: 'none' })
      expect(mockSerialSendHex.mock.calls.map(([data]) => new TextDecoder().decode(data))).toEqual(['A\n', 'B\r\n', 'C'])
      expect(settings.sendLineEnding.value.id).toBe('CRLF')
    })

    it('填入停用的固定行尾时草稿显示该选项，清空后恢复主发送偏好', async () => {
      const settings = useLineEndingStore.mock.results.at(-1).value
      await store.fillQuickInput({ content: 'AT=', isHex: false, lineEnding: 'CR', fillOnly: true })
      const selected = store.draftLineEndingOptions.value.find(option => option.id === store.draftSendLineEndingId.value)
      expect(selected.sequence).toBe('\r')
      store.sendData.value += '1'
      await store.send()
      store.clear()
      expect(store.draftSendLineEndingId.value).toBe('CRLF')
      expect(store.draftAutoAppendLineEnding.value).toBe(false)
      expect(settings.enabledLineEndings.value.some(option => option.id === 'CR')).toBe(false)
      expect(new TextDecoder().decode(mockSerialSendHex.mock.lastCall[0])).toBe('AT=1\r')
    })

    it('hEX 沿用校验位设置', async () => {
      store.checkAlgorithm.value = 'test'
      store.checkAlgorithms.value = [{ name: 'test', algorithm: bytes => [bytes[0] + bytes[1]] }]
      await store.sendQuickInput({ content: '01 02', isHex: true })
      expect(Array.from(mockSerialSendHex.mock.calls[0][0])).toEqual([1, 2, 3])
    })

    it('发送中互斥，失败后释放状态并保留草稿', async () => {
      store.sendData.value = 'draft'
      let rejectWrite
      mockSerialSendHex.mockImplementationOnce(() => new Promise((resolve, reject) => rejectWrite = reject))
      const sending = store.sendQuickInput({ content: 'A', isHex: false })
      expect(store.isQuickSending.value).toBe(true)
      expect(store.canSend.value).toBe(false)
      await expect(store.sendQuickInput({ content: 'B' })).rejects.toThrow('其他发送')
      await expect(store.fillQuickInput({ content: 'C' })).rejects.toThrow('停止当前发送')
      await store.send()
      expect(mockSerialSendHex).toHaveBeenCalledTimes(1)
      rejectWrite(new Error('disconnected'))
      await expect(sending).rejects.toThrow('disconnected')
      expect(store.isQuickSending.value).toBe(false)
      expect(store.sendData.value).toBe('draft')
      expect(mockAddRecord).not.toHaveBeenCalled()
    })

    it('错误 HEX 与自动/文件发送期间不会写设备', async () => {
      await expect(store.sendQuickInput({ content: '0G', isHex: true })).rejects.toThrow('HEX')
      store.isAutoSending.value = true
      await expect(store.sendQuickInput({ content: 'AT' })).rejects.toThrow('其他发送')
      store.isAutoSending.value = false
      store.isFileSending.value = true
      await expect(store.sendQuickInput({ content: 'AT' })).rejects.toThrow('其他发送')
      expect(mockSerialSendHex).not.toHaveBeenCalled()
    })

    it('填入 HEX 不会再次被格式 watcher 转码，覆盖文件并重置历史导航', async () => {
      store.sendData.value = 'old draft'
      await store.selectFile({ name: 'file.bin', size: 1, arrayBuffer: async () => new Uint8Array([9]).buffer })
      store.historyIndex.value = 2
      await store.fillQuickInput({ content: '01 FF', isHex: true, lineEnding: 'inherit' })
      expect(store.sendType.value).toBe('hex')
      expect(store.sendData.value).toBe('01 FF')
      expect(store.selectedFilePayload.value).toBeNull()
      expect(store.historyIndex.value).toBe(-1)
      expect(mockSerialSendHex).not.toHaveBeenCalled()
    })
  })
})
