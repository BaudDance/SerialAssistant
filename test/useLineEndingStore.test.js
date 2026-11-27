import { beforeEach, describe, expect, it, vi } from 'vitest'

async function loadLineEndings() {
  vi.resetModules()
  const { useLineEndingStore } = await import('../src/store/useLineEndingStore.js')
  return useLineEndingStore()
}

describe('换行符设置', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it.each([null, '无'])('无发送格式偏好时发送框默认 CRLF，终端默认 LF（旧行尾 %s）', async (legacyMode) => {
    if (legacyMode !== null)
      localStorage.setItem('LineEnding:Mode', legacyMode)
    const store = await loadLineEndings()
    expect(store.enabledLineEndings.value.map(option => option.id)).toEqual(['CRLF', 'LF'])
    expect(store.lineEndings.value.find(option => option.id === 'CR').enabled).toBe(false)
    expect(store.sendLineEnding.value.sequence).toBe('\r\n')
    expect(store.terminalLineEnding.value.sequence).toBe('\n')
    expect(store.autoAppendLineEnding.value).toBe(false)
  })

  it('保留旧的主发送和终端格式，分别持久化选择', async () => {
    localStorage.setItem('LineEnding:Mode', 'CRLF')
    localStorage.setItem('Terminal:EnterMode', 'CR')
    const store = await loadLineEndings()
    expect(store.sendLineEnding.value.sequence).toBe('\r\n')
    expect(store.terminalLineEnding.value.sequence).toBe('\r')
    expect(store.autoAppendLineEnding.value).toBe(true)
    expect(store.enabledLineEndings.value.map(option => option.id)).toContain('CR')

    store.sendLineEndingId.value = 'LF'
    const reloaded = await loadLineEndings()
    expect(reloaded.sendLineEnding.value.sequence).toBe('\n')
    expect(reloaded.terminalLineEnding.value.sequence).toBe('\r')
  })

  it('迁移自定义行尾的实际字符，恢复无效的终端选项', async () => {
    localStorage.setItem('LineEnding:Mode', '自定义')
    localStorage.setItem('LineEnding:Self', String.raw`\\r\\n`)
    localStorage.setItem('Terminal:EnterMode', 'INVALID')
    const store = await loadLineEndings()
    expect(store.sendLineEnding.value.sequence).toBe(String.raw`\\r\\n`)
    expect(store.autoAppendLineEnding.value).toBe(true)
    expect(store.terminalLineEnding.value.sequence).toBe('\n')
  })

  it('删除或停用当前格式时回退到 LF，再回退到启用项', async () => {
    const store = await loadLineEndings()
    store.addLineEnding('结束', 'END\n')
    const custom = store.enabledLineEndings.value.find(option => option.name === '结束')
    store.sendLineEndingId.value = custom.id
    store.terminalLineEndingId.value = 'CRLF'

    store.removeLineEnding(custom.id)
    expect(store.sendLineEndingId.value).toBe('LF')
    expect(store.terminalLineEndingId.value).toBe('CRLF')

    store.setLineEndingEnabled('LF', false)
    expect(store.sendLineEndingId.value).toBe('CRLF')
    expect(store.removeLineEnding('CRLF')).toBe(false)
    expect(store.enabledLineEndings.value.map(option => option.id)).toEqual(['CRLF'])
  })
})
