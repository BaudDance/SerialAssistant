import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import QuickInputDock from '../src/components/QuickInputPanel/QuickInputDock.vue'

vi.mock('../src/components/QuickInputPanel/QuickInputPanel.vue', () => ({ default: { template: '<div>快捷输入</div>' } }))
let app
let host
let observeResize
let disconnect

async function mountDock() {
  host = document.createElement('div')
  document.body.append(host)
  app = createApp(QuickInputDock)
  app.mount(host)
  observeResize([{ contentRect: { width: 1280 } }])
  await nextTick()
}

function handle() {
  return host.querySelector('[role="separator"]')
}

function pointer(type, x) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  handle().dispatchEvent(event)
}

beforeEach(() => {
  localStorage.clear()
  disconnect = vi.fn()
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { observeResize = callback }
    observe() {}
    disconnect() { disconnect() }
  })
})

afterEach(() => {
  app?.unmount()
  host?.remove()
  vi.unstubAllGlobals()
})

describe('快捷输入面板宽度', () => {
  it('支持拖动、边界限制、持久化与双击恢复', async () => {
    await mountDock()
    handle().setPointerCapture = vi.fn()
    expect(handle().getAttribute('aria-valuenow')).toBe('420')
    pointer('pointerdown', 900)
    pointer('pointermove', 840)
    pointer('pointerup', 840)
    await nextTick()
    expect(host.querySelector('aside').style.width).toBe('480px')
    expect(localStorage.getItem('layout:quickInputWidth')).toBe('480')
    app.unmount()
    host.remove()
    await mountDock()
    expect(host.querySelector('aside').style.width).toBe('480px')
    handle().dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    await nextTick()
    expect(handle().getAttribute('aria-valuenow')).toBe('640')
    handle().dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    await nextTick()
    expect(handle().getAttribute('aria-valuenow')).toBe('280')
    handle().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await nextTick()
    expect(handle().getAttribute('aria-valuenow')).toBe('420')
  })

  it('窗口缩小时约束展示宽度，恢复窗口后保持原偏好', async () => {
    localStorage.setItem('layout:quickInputWidth', '500')
    await mountDock()
    observeResize([{ contentRect: { width: 720 } }])
    await nextTick()
    expect(handle().getAttribute('aria-valuenow')).toBe('280')
    expect(localStorage.getItem('layout:quickInputWidth')).toBe('500')
    observeResize([{ contentRect: { width: 1280 } }])
    await nextTick()
    expect(handle().getAttribute('aria-valuenow')).toBe('500')
  })
})
