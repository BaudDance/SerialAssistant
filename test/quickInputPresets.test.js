import { describe, expect, it } from 'vitest'
import { createQuickInputConfig, normalizeQuickInputConfig } from '../src/utils/quickInputConfig'
import { createBdBt26QuickInputGroup, installQuickInputPresets, restoreBdBt26QuickInputPreset } from '../src/utils/quickInputPresets'

describe('bD-BT26 预置命令', () => {
  it('完整覆盖手册 27 条命令，使用文本、CRLF 和 UART，不配置默认快捷键', () => {
    const group = createBdBt26QuickInputGroup()
    expect(group.name).toBe('BD-BT26')
    expect(group.items.map(item => item.content)).toEqual([
      'AT',
      'AT+VERSION?',
      'AT+LADDR?',
      'AT+NAME?',
      'AT+BAUD?',
      'AT+STATE?',
      'AT+PEER?',
      'AT+NOTI?',
      'AT+ADV?',
      'AT+AUTOADV?',
      'AT+ADVI?',
      'AT+AUTOTRANS?',
      'AT+NAME=',
      'AT+BAUD=',
      'AT+ADVI=',
      'AT+NOTI=1',
      'AT+NOTI=0',
      'AT+ADV=1',
      'AT+ADV=0',
      'AT+AUTOADV=1',
      'AT+AUTOADV=0',
      'AT+AUTOTRANS=1',
      'AT+AUTOTRANS=0',
      'AT+TRANS',
      'AT+DISC',
      'AT+RESET',
      'AT+DEFAULT',
    ])
    expect(new Set(group.items.map(item => item.id)).size).toBe(27)
    expect(group.items.every(item => !item.isHex && item.lineEnding === 'CRLF' && item.transport === 'serial' && !item.shortcut)).toBe(true)
    expect(group.items.filter(item => item.fillOnly).map(item => item.content)).toEqual(['AT+NAME=', 'AT+BAUD=', 'AT+ADVI='])
    expect(group.items.filter(item => item.confirmBeforeSend).map(item => item.content)).toEqual(['AT+DEFAULT'])
    expect(createQuickInputConfig().groups.some(group => group.presetId === 'bd-bt26')).toBe(true)
  })

  it('已有配置只追加一次，修改、清空、删除之后不会被重置', () => {
    const original = normalizeQuickInputConfig([{ content: '个人命令', remark: '保留' }])
    const installed = installQuickInputPresets(original)
    expect(installed.groups[0]).toBe(original.groups[0])
    installed.groups[1].name = '我的蓝牙'
    installed.groups[1].items[0].content = 'AT+STATE?'
    expect(installQuickInputPresets(normalizeQuickInputConfig(installed))).toEqual(installed)
    installed.groups[1].items = []
    expect(installQuickInputPresets(normalizeQuickInputConfig(installed)).groups[1].items).toEqual([])
    installed.groups.pop()
    expect(installQuickInputPresets(normalizeQuickInputConfig(installed)).groups).toHaveLength(1)
  })

  it('同名个人分组保留，已有预置标识即使重命名也不会重复添加', () => {
    const personal = normalizeQuickInputConfig({ version: 2, groups: [{ name: 'BD-BT26', items: [{ content: '个人命令' }] }] })
    const installed = installQuickInputPresets(personal)
    expect(installed.groups.map(group => group.name)).toEqual(['BD-BT26', 'BD-BT26 (2)'])
    expect(installed.groups[0].items[0].content).toBe('个人命令')
    const imported = normalizeQuickInputConfig({ version: 2, groups: [{ ...createBdBt26QuickInputGroup(), name: '已改名' }] })
    expect(installQuickInputPresets(imported).groups).toHaveLength(1)
  })

  it('恢复只替换预置命令，保留其分组名称位置和其他个人命令', () => {
    const config = installQuickInputPresets(normalizeQuickInputConfig([{ content: '个人命令', shortcut: 'Ctrl+Alt+Q' }]))
    const originalGroup = config.groups[1]
    originalGroup.name = '我的蓝牙'
    originalGroup.items = []
    const restored = restoreBdBt26QuickInputPreset(config, originalGroup.id)
    expect(restored.groupId).toBe(originalGroup.id)
    expect(restored.config.groups[1].name).toBe('我的蓝牙')
    expect(restored.config.groups[1].items).toHaveLength(27)
    expect(restored.config.groups[0]).toBe(config.groups[0])
    config.groups.pop()
    const readded = restoreBdBt26QuickInputPreset(config)
    expect(readded.config.groups).toHaveLength(2)
    expect(readded.config.groups[1].items).toHaveLength(27)
  })

  it('导入导出归一化保留预置标记、安装记录、说明和发送选项', () => {
    const config = createQuickInputConfig()
    expect(normalizeQuickInputConfig(JSON.parse(JSON.stringify(config)))).toEqual(config)
    const group = config.groups.find(group => group.presetId === 'bd-bt26')
    group.items.find(item => item.fillOnly).shortcut = 'Ctrl+Alt+Q'
    const normalized = normalizeQuickInputConfig(config)
    expect(normalized.groups.find(group => group.presetId === 'bd-bt26').items.find(item => item.fillOnly).shortcut).toBe('')
  })
})
