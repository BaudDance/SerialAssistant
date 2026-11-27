import { useLocalStorage, useStorage } from '@vueuse/core'
import { computed, ref } from 'vue'
import {
  BUILTIN_SERIAL_DATA_FONT_FAMILY,
  createSerialDataFontStack,
  normalizeSerialDataFontFamily,
} from '@/utils/serialDataFont'

const deviceType = useLocalStorage('deviceType', 'serial', {
  listenToStorageChanges: false,
}) // serial, ble

const serialDataFontFamily = useLocalStorage('SerialData:FontFamily', BUILTIN_SERIAL_DATA_FONT_FAMILY, {
  listenToStorageChanges: false,
})

const serialDataFontStack = computed(() => {
  const normalized = normalizeSerialDataFontFamily(serialDataFontFamily.value)
  if (normalized !== serialDataFontFamily.value)
    serialDataFontFamily.value = normalized
  return createSerialDataFontStack(normalized)
})

// 发送输入框 hex 模式的输入模式 normal: 正常输入 format: 格式化输入
const sendHexInputMode = useLocalStorage('sendInputHexMode', 'format', {
  listenToStorageChanges: false,
})

// 记录缓存设置
const recordCacheEnabled = useStorage('recordCacheEnabled', ref(true))

export function useSettingStore() {
  return {
    serialDataFontFamily,
    serialDataFontStack,
    deviceType,
    sendHexInputMode,
    recordCacheEnabled,
  }
}
