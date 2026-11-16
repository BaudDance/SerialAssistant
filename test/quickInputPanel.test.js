import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, ref } from 'vue'
import QuickInputPanel from '../src/components/QuickInputPanel/QuickInputPanel.vue'

const sendQuickInput = vi.hoisted(() => vi.fn())
const fillQuickInput = vi.hoisted(() => vi.fn())
const state = {
  serialConnected: ref(true),
  bleConnected: ref(false),
  deviceType: ref('serial'),
  isQuickSending: ref(false),
  isSending: ref(false),
  isFileSending: ref(false),
  isAutoSending: ref(false),
  showSendPanel: ref(false),
  showQuickInputPanel: ref(true),
}
vi.mock('@/store/useSendStore', () => ({ useSendStore: () => ({ sendQuickInput, fillQuickInput, ...state }) }))
vi.mock('@/store/useSettingStore', () => ({ useSettingStore: () => state }))
vi.mock('@/composables/useLayout', () => ({ useLayout: () => state }))

let app
let host

async function mountPanel() {
  host = document.createElement('div')
  document.body.append(host)
  app = createApp(QuickInputPanel)
  app.provide('serial', { connected: state.serialConnected })
  app.provide('ble', { connected: state.bleConnected })
  app.mount(host)
  await nextTick()
}

function storedConfig() {
  return JSON.parse(localStorage.getItem('quickInputs:v2'))
}

function contents() {
  return Array.from(host.querySelectorAll('[role="tabpanel"][data-state="active"] article .serial-data-font'), element => element.textContent.trim())
}

function button(label) {
  return Array.from(document.querySelectorAll('button')).find((element) => {
    const panel = element.closest('[role="tabpanel"]')
    return (!panel || panel.dataset.state === 'active') && (element.getAttribute('aria-label') === label || element.textContent.trim() === label)
  })
}

async function click(label) {
  const target = button(label)
  expect(target, `button ${label}`).toBeTruthy()
  target.click()
  await nextTick()
}

async function setInput(id, value) {
  const target = document.getElementById(id)
  target.value = value
  target.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}

async function openMenu(label) {
  button(label).click()
  await nextTick()
  await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeTruthy())
}

async function menuItem(label) {
  const target = Array.from(document.querySelectorAll('[role="menuitem"]')).find(element => element.textContent.trim() === label)
  expect(target, `menu item ${label}`).toBeTruthy()
  target.click()
  await nextTick()
}

async function switchTab(name) {
  const tab = Array.from(host.querySelectorAll('[role="tab"]')).find(element => element.textContent.trim().startsWith(name))
  tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
  await nextTick()
  await new Promise(resolve => requestAnimationFrame(resolve))
  await nextTick()
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  state.serialConnected.value = true
  state.bleConnected.value = false
  state.deviceType.value = 'serial'
  state.isQuickSending.value = false
  state.isSending.value = false
  state.isFileSending.value = false
  state.isAutoSending.value = false
  state.showSendPanel.value = false
  sendQuickInput.mockResolvedValue(undefined)
  fillQuickInput.mockResolvedValue(undefined)
})

afterEach(async () => {
  app?.unmount()
  host?.remove()
  await nextTick()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('快捷输入面板', () => {
  it('迁移旧缓存，备注成为名称，坏 ID 修复后重新加载保持稳定', async () => {
    const legacy = [
      { id: '', content: 'A', remark: '保留备注', enabled: false, delay: 1250 },
      { id: '', content: 'B', isHex: true },
      { content: 'C' },
    ]
    localStorage.setItem('quickInputs', JSON.stringify(legacy))
    await mountPanel()
    expect(contents()).toEqual(['A', 'B', 'C'])
    expect(host.textContent).toContain('保留备注')
    const items = storedConfig().groups[0].items
    expect(new Set(items.map(item => item.id)).size).toBe(3)
    expect(items[0]).toMatchObject({ name: '保留备注', content: 'A' })
    expect(localStorage.getItem('quickInputs')).toBe(JSON.stringify(legacy))
    expect(host.textContent).not.toMatch(/循环发送|全部启用|延时/)
    app.unmount()
    host.remove()
    await mountPanel()
    expect(storedConfig().groups[0].items).toEqual(items)
  })

  it('新增三条命令，删除中间一条只移除目标且重新加载保持', async () => {
    localStorage.setItem('quickInputs', '[]')
    await mountPanel()
    for (const content of ['A', 'B', 'C']) {
      await click('新增命令')
      await setInput('quick-command-content', content)
      await click('保存命令')
    }
    expect(contents()).toEqual(['A', 'B', 'C'])
    await openMenu('命令菜单 B')
    await menuItem('删除命令')
    expect(contents()).toEqual(['A', 'C'])
    app.unmount()
    host.remove()
    await mountPanel()
    expect(contents()).toEqual(['A', 'C'])
    expect(new Set(storedConfig().groups[0].items.map(item => item.id)).size).toBe(2)
  })

  it('新增、切换和恢复分组，独立保存各组命令', async () => {
    localStorage.setItem('quickInputs', JSON.stringify([{ content: 'AT' }]))
    await mountPanel()
    await click('新增分组')
    await setInput('quick-group-name', '电机')
    await click('保存分组')
    expect(contents()).toEqual([])
    await click('新增命令')
    await setInput('quick-command-content', 'MOTOR')
    await click('保存命令')
    expect(contents()).toEqual(['MOTOR'])
    await switchTab('常用')
    expect(contents()).toEqual(['AT'])
    await switchTab('电机')
    expect(contents()).toEqual(['MOTOR'])
    app.unmount()
    host.remove()
    await mountPanel()
    expect(contents()).toEqual(['MOTOR'])
  })

  it('快捷键跨分组触发原命令，输入、弹窗、组合输入和长按不发送', async () => {
    localStorage.setItem('quickInputs:v2', JSON.stringify({
      version: 2,
      groups: [
        { id: 'a', name: '常用', items: [{ id: 'a', content: 'AT' }] },
        { id: 'b', name: '电机', items: [{ id: 'b', content: 'MOTOR', shortcut: 'Ctrl+Alt+Q' }] },
      ],
    }))
    await mountPanel()
    const key = options => new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, altKey: true, bubbles: true, cancelable: true, ...options })
    document.body.dispatchEvent(key())
    expect(sendQuickInput).toHaveBeenCalledWith(expect.objectContaining({ id: 'b', content: 'MOTOR' }))
    await nextTick()
    sendQuickInput.mockClear()
    document.body.dispatchEvent(key({ repeat: true }))
    document.body.dispatchEvent(key({ isComposing: true }))
    const input = document.createElement('textarea')
    document.body.append(input)
    input.dispatchEvent(key())
    input.remove()
    await click('新增命令')
    document.body.dispatchEvent(key())
    expect(sendQuickInput).not.toHaveBeenCalled()
    await click('取消')
    state.deviceType.value = 'ble'
    await nextTick()
    document.body.dispatchEvent(key())
    expect(sendQuickInput).not.toHaveBeenCalled()
    state.deviceType.value = 'serial'
    state.isFileSending.value = true
    document.body.dispatchEvent(key())
    expect(sendQuickInput).not.toHaveBeenCalled()
    state.isFileSending.value = false
    app.unmount()
    app = null
    document.body.dispatchEvent(key())
    expect(sendQuickInput).not.toHaveBeenCalled()
  })

  it('hEX 校验与快捷键冲突阻止保存，不改变已有命令', async () => {
    localStorage.setItem('quickInputs', JSON.stringify([{ content: '01', isHex: true, shortcut: 'Ctrl+Alt+Q' }]))
    await mountPanel()
    await click('新增命令')
    await setInput('quick-command-content', '02')
    document.getElementById('quick-command-shortcut').dispatchEvent(new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, altKey: true, bubbles: true }))
    await click('保存命令')
    expect(document.querySelector('[role="alert"]').textContent).toContain('快捷键已被')
    expect(storedConfig().groups[0].items).toHaveLength(1)
    await click('清除')
    const format = document.getElementById('quick-command-format')
    format.value = 'true'
    format.dispatchEvent(new Event('change', { bubbles: true }))
    await setInput('quick-command-content', '0G')
    await click('保存命令')
    expect(document.querySelector('[role="alert"]').textContent).toContain('HEX')
    expect(storedConfig().groups[0].items).toHaveLength(1)
  })

  it('直接发送不依赖旧启用开关，填入发送框会展开主发送区', async () => {
    localStorage.setItem('quickInputs', JSON.stringify([{ content: 'AT', enabled: false }]))
    await mountPanel()
    await click('发送命令 AT')
    expect(sendQuickInput).toHaveBeenCalledWith(expect.objectContaining({ content: 'AT' }))
    await click('填入发送框 AT')
    expect(fillQuickInput).toHaveBeenCalledWith(expect.objectContaining({ content: 'AT' }))
    expect(state.showSendPanel.value).toBe(true)
  })

  it('导入旧配置时追加分组，修复重复 ID 并保留原有命令', async () => {
    localStorage.setItem('quickInputs', JSON.stringify([{ content: '原有' }]))
    await mountPanel()
    const file = new File([JSON.stringify([{ id: 'same', content: '导入 A' }, { id: 'same', content: '导入 B' }])], 'old.json')
    const input = host.querySelector('input[type="file"]')
    Object.defineProperty(input, 'files', { value: [file] })
    input.dispatchEvent(new Event('change'))
    await vi.waitFor(() => expect(contents()).toEqual(['导入 A', '导入 B']))
    const groups = storedConfig().groups
    expect(groups).toHaveLength(3)
    expect(groups[0].items[0].content).toBe('原有')
    expect(groups[1].name).toBe('BD-BT26')
    expect(groups[2].name).toBe('常用 (2)')
    expect(new Set(groups[2].items.map(item => item.id)).size).toBe(2)
  })

  it('bD-BT26 预置可编辑和重命名，重载后保留命令、快捷键与说明', async () => {
    await mountPanel()
    expect(button('恢复 BD-BT26 预置命令')).toBeUndefined()
    await switchTab('BD-BT26')
    expect(button('恢复 BD-BT26 预置命令')).toBeTruthy()
    expect(contents()).toHaveLength(27)
    await click('编辑命令 查询固件版本')
    await setInput('quick-command-name', '我的版本查询')
    await setInput('quick-command-description', '自定义备注')
    document.getElementById('quick-command-shortcut').dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, altKey: true, bubbles: true }))
    await click('保存命令')
    await openMenu('面板菜单')
    expect(document.querySelector('[role="menu"]').textContent).not.toContain('恢复 BD-BT26 标签组')
    await menuItem('重命名分组')
    await setInput('quick-group-name', '我的 BD-BT26')
    await click('保存分组')
    const group = storedConfig().groups.find(group => group.presetId === 'bd-bt26')
    expect(group.name).toBe('我的 BD-BT26')
    expect(group.items.find(item => item.content === 'AT+VERSION?')).toMatchObject({
      name: '我的版本查询',
      description: '自定义备注',
      shortcut: 'Ctrl+Alt+V',
      lineEnding: 'CRLF',
      transport: 'serial',
    })
    app.unmount()
    host.remove()
    await mountPanel()
    expect(storedConfig().groups.filter(group => group.presetId === 'bd-bt26')).toEqual([group])
    expect(contents()).toHaveLength(27)
    expect(button('恢复 BD-BT26 预置命令')).toBeTruthy()
  })

  it('bD-BT26 参数模板只提供填入，填写并取消仅填入后可保存为直接发送命令', async () => {
    await mountPanel()
    await switchTab('BD-BT26')
    for (const name of ['设置蓝牙名称', '设置串口波特率', '设置广播间隔'])
      expect(button(`发送命令 ${name}`)).toBeUndefined()
    await click('填入发送框 设置蓝牙名称')
    expect(fillQuickInput).toHaveBeenCalledWith(expect.objectContaining({ content: 'AT+NAME=', fillOnly: true, lineEnding: 'CRLF', transport: 'serial' }))
    expect(sendQuickInput).not.toHaveBeenCalled()
    await click('编辑命令 设置蓝牙名称')
    await setInput('quick-command-content', 'AT+NAME=MyBLE')
    const label = Array.from(document.querySelectorAll('label')).find(label => label.textContent.trim() === '仅填入发送框')
    label.querySelector('input').click()
    await click('保存命令')
    await click('发送命令 设置蓝牙名称')
    expect(sendQuickInput).toHaveBeenCalledWith(expect.objectContaining({ content: 'AT+NAME=MyBLE', fillOnly: false }))
  })

  it('bD-BT26 在 BLE 通道禁止直接发送和填入，跨分组快捷键也遵守串口限制', async () => {
    await mountPanel()
    await switchTab('BD-BT26')
    await click('编辑命令 查询固件版本')
    document.getElementById('quick-command-shortcut').dispatchEvent(new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, altKey: true, bubbles: true }))
    await click('保存命令')
    state.bleConnected.value = true
    state.deviceType.value = 'ble'
    await nextTick()
    expect(button('发送命令 查询固件版本').disabled).toBe(true)
    expect(button('填入发送框 设置蓝牙名称').disabled).toBe(true)
    const key = () => new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, altKey: true, bubbles: true, cancelable: true })
    document.body.dispatchEvent(key())
    expect(sendQuickInput).not.toHaveBeenCalled()
    state.deviceType.value = 'serial'
    await switchTab('常用')
    document.body.dispatchEvent(key())
    expect(sendQuickInput).toHaveBeenCalledWith(expect.objectContaining({ content: 'AT+VERSION?', transport: 'serial', lineEnding: 'CRLF' }))
  })

  it('恢复模块默认配置先确认，取消不发送，确认后只发一条命令', async () => {
    await mountPanel()
    await switchTab('BD-BT26')
    await click('发送命令 恢复默认配置')
    expect(document.querySelector('[role="dialog"]').textContent).toContain('9600')
    expect(sendQuickInput).not.toHaveBeenCalled()
    await click('取消')
    expect(sendQuickInput).not.toHaveBeenCalled()
    await click('发送命令 恢复默认配置')
    await click('确认发送命令')
    expect(sendQuickInput).toHaveBeenCalledTimes(1)
    expect(sendQuickInput).toHaveBeenCalledWith(expect.objectContaining({ content: 'AT+DEFAULT', confirmBeforeSend: true }))
  })

  it('删除 BD-BT26 后重载不补回，可从面板菜单恢复且保留个人分组', async () => {
    localStorage.setItem('quickInputs', JSON.stringify([{ content: '个人命令' }]))
    await mountPanel()
    await switchTab('BD-BT26')
    await openMenu('面板菜单')
    await menuItem('删除当前分组…')
    await click('确认删除分组')
    app.unmount()
    host.remove()
    await mountPanel()
    expect(storedConfig().groups).toHaveLength(1)
    expect(contents()).toEqual(['个人命令'])
    expect(button('恢复 BD-BT26 预置命令')).toBeUndefined()
    await openMenu('面板菜单')
    await menuItem('恢复 BD-BT26 标签组')
    expect(storedConfig().groups).toHaveLength(1)
    await click('确认恢复 BD-BT26 预置命令')
    await vi.waitFor(() => expect(contents()).toHaveLength(27))
    expect(storedConfig().groups[0].items[0].content).toBe('个人命令')
    expect(storedConfig().groups[1].presetId).toBe('bd-bt26')
    expect(button('恢复 BD-BT26 预置命令')).toBeTruthy()
    await openMenu('面板菜单')
    expect(document.querySelector('[role="menu"]').textContent).not.toContain('恢复 BD-BT26 标签组')
  })
})
