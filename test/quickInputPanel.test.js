import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, ref } from 'vue'
import QuickInputPanel from '../src/components/QuickInputPanel/QuickInputPanel.vue'

vi.mock('@/store/useSendStore', () => ({
  useSendStore: () => ({ send: vi.fn(), sendData: ref('') }),
}))
vi.mock('@/store/useSerialStore', () => ({
  useSerialStore: () => ({ sendType: ref('ascii') }),
}))

let app
let host

async function mountPanel() {
  host = document.createElement('div')
  document.body.append(host)
  app = createApp(QuickInputPanel)
  app.provide('serial', { connected: ref(false) })
  app.provide('ble', { connected: ref(false) })
  app.mount(host)
  await nextTick()
}

function storedItems() {
  return JSON.parse(localStorage.getItem('quickInputs'))
}

function contents() {
  return Array.from(host.querySelectorAll('input[placeholder="请输入内容"]'), input => input.value)
}

async function deleteAt(index) {
  const buttons = Array.from(host.querySelectorAll('tbody button')).filter(button => button.textContent.trim() === '删除')
  buttons[index].click()
  await nextTick()
}

beforeEach(() => localStorage.clear())
afterEach(() => {
  app?.unmount()
  host?.remove()
  vi.restoreAllMocks()
})

describe('快捷输入面板删除回归', () => {
  it('连续新增后删除第二条只移除第二条，重新加载后结果保持', async () => {
    localStorage.setItem('quickInputs', '[]')
    await mountPanel()
    for (const label of ['A', 'B', 'C']) {
      host.querySelector('.lucide-plus').closest('button').click()
      await nextTick()
      const input = Array.from(host.querySelectorAll('input[placeholder="请输入内容"]')).at(-1)
      input.value = label
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await nextTick()
    }
    expect(contents()).toEqual(['A', 'B', 'C'])
    expect(new Set(storedItems().map(item => item.id)).size).toBe(3)
    await deleteAt(1)
    expect(contents()).toEqual(['A', 'C'])
    expect(storedItems().map(item => item.content)).toEqual(['A', 'C'])
    app.unmount()
    host.remove()
    await mountPanel()
    expect(contents()).toEqual(['A', 'C'])
    await deleteAt(1)
    expect(contents()).toEqual(['A'])
  })

  it('已有坏 ID 的缓存自动迁移，保留备注等字段且能准确删除', async () => {
    const items = [
      { id: '', content: 'A', remark: '保留备注', enabled: true, delay: 1250, isHex: false },
      { id: '', content: 'B', delay: 500 },
      { content: 'C', delay: 1000 },
    ]
    localStorage.setItem('quickInputs', JSON.stringify(items))
    await mountPanel()
    expect(contents()).toEqual(['A', 'B', 'C'])
    expect(new Set(storedItems().map(item => item.id)).size).toBe(3)
    const ids = storedItems().map(item => item.id)
    expect(storedItems()[0]).toMatchObject({ ...items[0], id: ids[0] })
    app.unmount()
    host.remove()
    await mountPanel()
    expect(storedItems().map(item => item.id)).toEqual(ids)
    await deleteAt(2)
    expect(contents()).toEqual(['A', 'B'])
  })

  it('导入重复和缺失 ID 的配置后只删除目标行', async () => {
    await mountPanel()
    const file = new File([JSON.stringify([
      { id: 'same', content: '导入 A' },
      { id: 'same', content: '导入 B' },
      { content: '导入 C' },
    ])], 'quick-inputs.json', { type: 'application/json' })
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function () {
      if (this.type === 'file') {
        Object.defineProperty(this, 'files', { value: [file] })
        this.dispatchEvent(new Event('change'))
      }
    })
    host.querySelector('.lucide-download').closest('button').click()
    await vi.waitFor(() => expect(contents()).toEqual(['导入 A', '导入 B', '导入 C']))
    click.mockRestore()
    expect(new Set(storedItems().map(item => item.id)).size).toBe(3)
    await deleteAt(1)
    expect(contents()).toEqual(['导入 A', '导入 C'])
  })

  it('默认配置的删除也只影响目标行', async () => {
    await mountPanel()
    const initial = contents()
    await deleteAt(1)
    expect(contents()).toEqual(initial.filter((_, index) => index !== 1))
  })
})
