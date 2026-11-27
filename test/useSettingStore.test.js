import { beforeEach, describe, expect, it, vi } from 'vitest'

async function loadSettingStore() {
  vi.resetModules()
  const { useSettingStore } = await import('../src/store/useSettingStore.js')
  return useSettingStore()
}

describe('useSettingStore - 收发字体设置', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('应该默认使用内置中文等宽字体', async () => {
    const store = await loadSettingStore()

    expect(store.serialDataFontFamily.value).toBe('SerialAssistant Data Mono')
    expect(store.serialDataFontStack.value).toBe('"SerialAssistant Data Mono", monospace')
  })

  it('应该持久化自定义字体并追加系统等宽兜底', async () => {
    localStorage.setItem('SerialData:FontFamily', 'Sarasa Mono SC')
    const store = await loadSettingStore()

    expect(store.serialDataFontFamily.value).toBe('Sarasa Mono SC')
    expect(store.serialDataFontStack.value).toBe('"Sarasa Mono SC", monospace')
  })

  it('空字体名称应该回退到内置字体', async () => {
    localStorage.setItem('SerialData:FontFamily', '')
    const store = await loadSettingStore()

    expect(store.serialDataFontStack.value).toBe('"SerialAssistant Data Mono", monospace')
    expect(store.serialDataFontFamily.value).toBe('SerialAssistant Data Mono')
  })
})
