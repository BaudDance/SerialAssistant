import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useBle } from '../src/composables/useBle'

const recordCache = vi.hoisted(() => ({
  currentSessionId: { value: null },
  createDeviceInfo: vi.fn((type, id, name) => ({ type, id, name })),
  updateCurrentSessionDevice: vi.fn(),
}))

vi.mock('@vueuse/core', () => ({
  useSupported: () => ({ value: true }),
}))

vi.mock('@/composables/useNprogress', () => ({
  useNprogress: () => ({
    start: vi.fn(),
    done: vi.fn(),
  }),
}))

vi.mock('@/composables/useRecordCache', () => ({
  useRecordCache: () => recordCache,
}))

function nameValue(name) {
  const bytes = new TextEncoder().encode(name)
  // 保留前后无关字节，确保只解码 DataView 所指向的范围。
  const buffer = new Uint8Array(bytes.length + 2)
  buffer.set(bytes, 1)
  return new DataView(buffer.buffer, 1, bytes.length)
}

const CUSTOM_PROFILE = {
  custom: true,
  service: 'FFE0',
  writeCharacteristic: 'FFE1',
  notifyCharacteristic: 'FFE2',
}

/**
 * 创建可配置的 Web Bluetooth GATT 测试替身
 * @param {object} options 特征能力配置
 * @param {boolean} [options.write] 是否支持带响应写入
 * @param {boolean} [options.writeWithoutResponse] 是否支持无响应写入
 * @param {boolean} [options.notify] 是否支持通知
 * @returns {object} 设备、服务、特征和事件监听器测试替身
 */
function createGattMocks({ write = true, writeWithoutResponse = true, notify = true } = {}) {
  const deviceListeners = new Map()
  const characteristicListeners = new Map()
  const writeCharacteristic = {
    properties: { write, writeWithoutResponse },
    writeValueWithoutResponse: vi.fn().mockResolvedValue(undefined),
    writeValueWithResponse: vi.fn().mockResolvedValue(undefined),
  }
  const notifyCharacteristic = {
    properties: { notify, indicate: false },
    startNotifications: vi.fn().mockResolvedValue(undefined),
    stopNotifications: vi.fn().mockResolvedValue(undefined),
    addEventListener: vi.fn((name, listener) => characteristicListeners.set(name, listener)),
    removeEventListener: vi.fn((name, listener) => {
      if (characteristicListeners.get(name) === listener)
        characteristicListeners.delete(name)
    }),
  }
  const service = {
    getCharacteristic: vi.fn(async uuid => uuid === 0xFFE1 ? writeCharacteristic : notifyCharacteristic),
  }
  const nameCharacteristic = {
    readValue: vi.fn().mockResolvedValue(nameValue('测试蓝牙设备')),
  }
  const gapService = {
    getCharacteristic: vi.fn().mockResolvedValue(nameCharacteristic),
  }
  const server = {
    getPrimaryService: vi.fn(async uuid => uuid === 0x1800 ? gapService : service),
  }
  const gatt = {
    connected: false,
    connect: vi.fn(async () => {
      gatt.connected = true
      return server
    }),
    disconnect: vi.fn(() => {
      gatt.connected = false
    }),
  }
  const device = {
    id: 'test-device',
    name: '测试蓝牙设备',
    gatt,
    addEventListener: vi.fn((name, listener) => deviceListeners.set(name, listener)),
    removeEventListener: vi.fn((name, listener) => {
      if (deviceListeners.get(name) === listener)
        deviceListeners.delete(name)
    }),
  }

  return {
    characteristicListeners,
    device,
    deviceListeners,
    gatt,
    gapService,
    nameCharacteristic,
    notifyCharacteristic,
    server,
    service,
    writeCharacteristic,
  }
}

/**
 * 将蓝牙测试替身安装到 jsdom 的 navigator
 * @param {object} device 系统设备选择器应返回的设备
 * @returns {object} requestDevice 调用测试替身
 */
function installBluetoothMock(device) {
  const bluetooth = {
    getAvailability: vi.fn().mockResolvedValue(true),
    requestDevice: vi.fn().mockResolvedValue(device),
  }
  Object.defineProperty(globalThis.navigator, 'bluetooth', {
    configurable: true,
    value: bluetooth,
  })
  return bluetooth
}

describe('useBle GATT 连接', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    recordCache.currentSessionId.value = null
    delete window.term
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('使用自定义服务授权请求设备并完成收发', async () => {
    const mocks = createGattMocks()
    const bluetooth = installBluetoothMock(mocks.device)
    const onReadFrame = vi.fn()
    const ble = useBle({ onReadFrame })

    await expect(ble.requestDevice(CUSTOM_PROFILE)).resolves.toBe(mocks.device)
    expect(bluetooth.requestDevice).toHaveBeenCalledWith({
      acceptAllDevices: true,
      optionalServices: [0xFFE0, 0x1800],
    })

    await ble.connectDevice(CUSTOM_PROFILE)
    expect(ble.connected.value).toBe(true)
    expect(mocks.server.getPrimaryService).toHaveBeenCalledWith(0xFFE0)
    expect(mocks.notifyCharacteristic.startNotifications).toHaveBeenCalledOnce()

    const notificationBuffer = Uint8Array.of(0xFF, 0x01, 0x02, 0xEE).buffer
    const notificationListener = mocks.characteristicListeners.get('characteristicvaluechanged')
    notificationListener({
      target: { value: new DataView(notificationBuffer, 1, 2) },
    })
    expect(Array.from(onReadFrame.mock.calls[0][0])).toEqual([0x01, 0x02])

    const data = Uint8Array.of(0x03, 0x04)
    await ble.sendHex(data)
    expect(mocks.writeCharacteristic.writeValueWithoutResponse).toHaveBeenCalledWith(data)
  })

  it('连接初始化失败时不进入已连接状态', async () => {
    const mocks = createGattMocks({ notify: false })
    installBluetoothMock(mocks.device)
    const ble = useBle()

    await ble.requestDevice(CUSTOM_PROFILE)
    await expect(ble.connectDevice(CUSTOM_PROFILE)).rejects.toThrow('不支持 GATT 通知或指示')

    expect(ble.connected.value).toBe(false)
    expect(mocks.gatt.disconnect).toHaveBeenCalledOnce()
    expect(mocks.deviceListeners.has('gattserverdisconnected')).toBe(false)
  })

  it('支持不配置通知特征的仅写连接', async () => {
    const mocks = createGattMocks({ write: true, writeWithoutResponse: false })
    installBluetoothMock(mocks.device)
    const ble = useBle()
    const writeOnlyProfile = {
      ...CUSTOM_PROFILE,
      notifyCharacteristic: '',
    }

    await ble.requestDevice(writeOnlyProfile)
    await ble.connectDevice(writeOnlyProfile)
    await ble.sendHex(Uint8Array.of(0x05))

    expect(ble.connected.value).toBe(true)
    expect(mocks.notifyCharacteristic.startNotifications).not.toHaveBeenCalled()
    expect(mocks.writeCharacteristic.writeValueWithResponse).toHaveBeenCalledOnce()
  })

  it('主动断开时停止通知并清理监听和连接状态', async () => {
    const mocks = createGattMocks()
    installBluetoothMock(mocks.device)
    const ble = useBle()

    await ble.requestDevice(CUSTOM_PROFILE)
    await ble.connectDevice(CUSTOM_PROFILE)
    await ble.disconnectDevice()

    expect(mocks.notifyCharacteristic.stopNotifications).toHaveBeenCalledOnce()
    expect(mocks.notifyCharacteristic.removeEventListener).toHaveBeenCalledWith(
      'characteristicvaluechanged',
      expect.any(Function),
    )
    expect(mocks.gatt.disconnect).toHaveBeenCalledOnce()
    expect(ble.connected.value).toBe(false)
    await expect(ble.sendHex(Uint8Array.of(0x06))).rejects.toThrow('尚未就绪')
  })

  it('设备主动断开时清理本地状态', async () => {
    const mocks = createGattMocks()
    installBluetoothMock(mocks.device)
    const ble = useBle()

    await ble.requestDevice(CUSTOM_PROFILE)
    await ble.connectDevice(CUSTOM_PROFILE)
    mocks.gatt.connected = false
    await mocks.deviceListeners.get('gattserverdisconnected')({ target: mocks.device })

    expect(ble.connected.value).toBe(false)
    expect(mocks.notifyCharacteristic.removeEventListener).toHaveBeenCalledOnce()
    expect(mocks.notifyCharacteristic.stopNotifications).not.toHaveBeenCalled()
  })

  it('同一设备改名后重新选择或直接重连均刷新显示和会话名称', async () => {
    const mocks = createGattMocks()
    mocks.device.name = '233'
    mocks.nameCharacteristic.readValue.mockResolvedValue(nameValue('233'))
    installBluetoothMock(mocks.device)
    recordCache.currentSessionId.value = 'session-1'
    const ble = useBle()

    await ble.requestDevice(CUSTOM_PROFILE)
    await ble.connectDevice(CUSTOM_PROFILE)
    expect(ble.deviceName.value).toBe('233')

    await ble.disconnectDevice()
    mocks.nameCharacteristic.readValue.mockResolvedValue(nameValue('233_TEST'))
    await ble.requestDevice(CUSTOM_PROFILE)
    await ble.connectDevice(CUSTOM_PROFILE)
    expect(ble.device.value).toBe(mocks.device)
    expect(mocks.device.name).toBe('233')
    expect(ble.deviceName.value).toBe('233_TEST')
    expect(recordCache.updateCurrentSessionDevice).toHaveBeenLastCalledWith('session-1', {
      type: 'bluetooth',
      id: 'test-device',
      name: '233_TEST',
    })

    await ble.disconnectDevice()
    mocks.nameCharacteristic.readValue.mockResolvedValue(nameValue('改名后的模块\0'))
    await ble.connectDevice(CUSTOM_PROFILE)
    expect(ble.deviceName.value).toBe('改名后的模块')
    expect(mocks.gapService.getCharacteristic).toHaveBeenCalledWith(0x2A00)
    expect(mocks.nameCharacteristic.readValue).toHaveBeenCalledTimes(3)
  })

  it.each(['服务不可用', '特征不可用', '读取失败', '空名称'])('%s 时回退到浏览器名称且仍可收发', async (failure) => {
    const mocks = createGattMocks()
    if (failure === '服务不可用') {
      mocks.server.getPrimaryService.mockImplementation(async (uuid) => {
        if (uuid === 0x1800)
          throw new Error('GAP service unavailable')
        return mocks.service
      })
    }
    else if (failure === '特征不可用') {
      mocks.gapService.getCharacteristic.mockRejectedValue(new Error('Device Name unavailable'))
    }
    else if (failure === '读取失败') {
      mocks.nameCharacteristic.readValue.mockRejectedValue(new Error('Read denied'))
    }
    else {
      mocks.nameCharacteristic.readValue.mockResolvedValue(nameValue(' \0'))
    }
    installBluetoothMock(mocks.device)
    const onReadFrame = vi.fn()
    const ble = useBle({ onReadFrame })
    await ble.requestDevice(CUSTOM_PROFILE)
    await ble.connectDevice(CUSTOM_PROFILE)

    expect(ble.connected.value).toBe(true)
    expect(ble.deviceName.value).toBe(mocks.device.name)
    await ble.sendHex(Uint8Array.of(0x42))
    expect(mocks.writeCharacteristic.writeValueWithoutResponse).toHaveBeenCalledOnce()
    mocks.characteristicListeners.get('characteristicvaluechanged')({
      target: { value: new DataView(Uint8Array.of(0x43).buffer) },
    })
    expect(onReadFrame).toHaveBeenCalledWith(Uint8Array.of(0x43))
  })

  it('切换到不支持名称读取的设备时不沿用上一台的 GATT 名称', async () => {
    const first = createGattMocks()
    first.nameCharacteristic.readValue.mockResolvedValue(nameValue('第一台的新名称'))
    const second = createGattMocks()
    second.device.id = 'second-device'
    second.device.name = '第二台'
    second.nameCharacteristic.readValue.mockRejectedValue(new Error('Read denied'))
    const bluetooth = installBluetoothMock(first.device)
    const ble = useBle()
    await ble.requestDevice(CUSTOM_PROFILE)
    await ble.connectDevice(CUSTOM_PROFILE)
    expect(ble.deviceName.value).toBe('第一台的新名称')
    await ble.disconnectDevice()

    bluetooth.requestDevice.mockResolvedValue(second.device)
    await ble.requestDevice(CUSTOM_PROFILE)
    expect(ble.deviceName.value).toBe('第二台')
    await ble.connectDevice(CUSTOM_PROFILE)
    expect(ble.deviceName.value).toBe('第二台')
  })

  it('名称读取超时仍能连接，迟到结果不会覆盖名称', async () => {
    vi.useFakeTimers()
    const mocks = createGattMocks()
    let resolveName
    mocks.nameCharacteristic.readValue.mockReturnValue(new Promise(resolve => resolveName = resolve))
    installBluetoothMock(mocks.device)
    const ble = useBle()
    await ble.requestDevice(CUSTOM_PROFILE)
    const connection = ble.connectDevice(CUSTOM_PROFILE)
    await vi.advanceTimersByTimeAsync(2000)
    await connection
    expect(ble.connected.value).toBe(true)
    expect(ble.deviceName.value).toBe(mocks.device.name)

    resolveName(nameValue('迟到的新名称'))
    await vi.advanceTimersByTimeAsync(0)
    expect(ble.deviceName.value).toBe(mocks.device.name)
  })

  it('读取名称期间设备断开时不恢复为已连接状态', async () => {
    const mocks = createGattMocks()
    let resolveName
    let startedReading
    const reading = new Promise(resolve => startedReading = resolve)
    mocks.nameCharacteristic.readValue.mockImplementation(() => {
      startedReading()
      return new Promise(resolve => resolveName = resolve)
    })
    installBluetoothMock(mocks.device)
    const ble = useBle()
    await ble.requestDevice(CUSTOM_PROFILE)
    const connection = ble.connectDevice(CUSTOM_PROFILE)
    const rejected = expect(connection).rejects.toThrow('蓝牙连接已断开')
    await reading
    mocks.gatt.connected = false
    await mocks.deviceListeners.get('gattserverdisconnected')({ target: mocks.device })
    resolveName(nameValue('断开后的名称'))
    await rejected
    expect(ble.connected.value).toBe(false)
    expect(ble.deviceName.value).toBe(mocks.device.name)
  })
})
