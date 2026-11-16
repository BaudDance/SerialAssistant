import { normalizeQuickInputIds } from './quickInputIds'
import { BD_BT26_PRESET_ID, installQuickInputPresets } from './quickInputPresets'
import { generateUUID } from './uuid'

export const QUICK_INPUT_STORAGE_KEY = 'quickInputs:v2'
export const QUICK_INPUT_LINE_ENDINGS = {
  inherit: '跟随主发送设置',
  none: '无',
  LF: 'LF',
  CR: 'CR',
  CRLF: 'CRLF',
}

export function createQuickInputConfig() {
  return installQuickInputPresets(normalizeQuickInputConfig([
    { content: 'AT+RST', remark: '重启模块' },
    { content: 'AT+GMR', remark: '查询版本信息' },
    { content: 'AT+CWLAP', remark: '扫描 WiFi 热点' },
    { content: '01 02 03 04', remark: 'HEX 测试数据', isHex: true },
    { content: 'AT+CWJAP="SSID","PASSWORD"', remark: '连接 WiFi 网络' },
  ]))
}

// 新格式与旧版对象数组共用入口；ID 在整个配置中唯一。
export function normalizeQuickInputConfig(data) {
  const groups = Array.isArray(data)
    ? [{ name: '常用', items: data }]
    : data?.version === 2 && Array.isArray(data.groups) ? data.groups : null
  if (!groups || groups.some(group => !group || typeof group.name !== 'string' || !Array.isArray(group.items)))
    throw new TypeError('快捷输入配置格式不正确')

  const normalizeIds = items => normalizeQuickInputIds(items.map(item =>
    item && typeof item.id === 'number' && Number.isFinite(item.id) ? { ...item, id: String(item.id) } : item,
  ))
  const normalizedGroups = normalizeIds(groups)
  const allItems = normalizeIds(groups.flatMap(group => group.items))
  const shortcuts = new Set()
  let offset = 0
  const result = normalizedGroups.map(group => ({
    id: String(group.id),
    name: group.name.trim() || '未命名分组',
    ...(group.presetId === BD_BT26_PRESET_ID ? { presetId: BD_BT26_PRESET_ID } : {}),
    items: allItems.slice(offset, offset += group.items.length).map((item) => {
      if (typeof item.content !== 'string')
        throw new TypeError('命令内容必须是文本')
      const shortcut = normalizeQuickInputShortcut(item.shortcut || '')
      const usableShortcut = item.fillOnly !== true && shortcut && !isReservedQuickInputShortcut(shortcut) && !shortcuts.has(shortcut) ? shortcut : ''
      if (usableShortcut)
        shortcuts.add(usableShortcut)
      return {
        id: String(item.id),
        name: typeof item.name === 'string' ? item.name : typeof item.remark === 'string' ? item.remark : '',
        content: item.content,
        isHex: item.isHex === true,
        lineEnding: Object.hasOwn(QUICK_INPUT_LINE_ENDINGS, item.lineEnding) ? item.lineEnding : 'inherit',
        shortcut: usableShortcut,
        transport: item.transport === 'serial' ? 'serial' : 'current',
        description: typeof item.description === 'string' ? item.description : '',
        fillOnly: item.fillOnly === true,
        confirmBeforeSend: item.confirmBeforeSend === true,
      }
    }),
  }))
  return {
    version: 2,
    groups: result.length ? result : [{ id: generateUUID(), name: '常用', items: [] }],
    installedPresets: Array.isArray(data?.installedPresets) && data.installedPresets.includes(BD_BT26_PRESET_ID) ? [BD_BT26_PRESET_ID] : [],
  }
}

export function quickInputContentError(item) {
  if (!item.content)
    return '请输入命令内容'
  if (item.isHex && !/^(?:[\da-f]{2})+$/i.test(item.content.replace(/\s/g, '')))
    return 'HEX 内容必须是完整的十六进制字节，例如 01 0A FF'
  return ''
}

export function normalizeQuickInputShortcut(value) {
  if (typeof value !== 'string' || !value)
    return ''
  const parts = value.split('+')
  const key = parts.pop().toUpperCase()
  if (!/^(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|ARROW(?:UP|DOWN|LEFT|RIGHT))$/.test(key))
    return ''
  const modifiers = ['Ctrl', 'Alt', 'Shift', 'Meta']
  if (parts.some(part => !modifiers.includes(part)))
    return ''
  return [...modifiers.filter(part => parts.includes(part)), key].join('+')
}

export function quickInputShortcutFromEvent(event) {
  if (event.isComposing || event.keyCode === 229 || event.getModifierState?.('AltGraph'))
    return ''
  return normalizeQuickInputShortcut([
    event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    event.metaKey && 'Meta',
    event.key,
  ].filter(Boolean).join('+'))
}

export function isReservedQuickInputShortcut(shortcut) {
  const parts = shortcut.split('+')
  const key = parts.at(-1)
  if (['F1', 'F3', 'F5', 'F6', 'F7', 'F10', 'F11', 'F12'].includes(key))
    return true
  if (parts.includes('Alt') && ['F4', 'ARROWLEFT', 'ARROWRIGHT'].includes(key))
    return true
  if (parts.includes('Alt') && !parts.includes('Ctrl') && !parts.includes('Meta') && ['D', 'E', 'F', 'T'].includes(key))
    return true
  // 避开应用现有历史导航，以及常见浏览器、编辑和系统快捷键。
  if (key.startsWith('ARROW') && parts.length === 1)
    return true
  if ((parts.includes('Ctrl') || parts.includes('Meta')) && !parts.includes('Alt'))
    return /^[0-9A-Z]$/.test(key)
  return false
}

export function isQuickInputEditingTarget(target) {
  return !!target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], .xterm')
}
