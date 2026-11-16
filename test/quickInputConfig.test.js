import { describe, expect, it } from 'vitest'
import { isReservedQuickInputShortcut, normalizeQuickInputConfig, quickInputContentError, quickInputShortcutFromEvent } from '../src/utils/quickInputConfig'

describe('快捷输入配置兼容', () => {
  it('迁移旧配置，保留顺序、备注、HEX 和唯一 ID，移除循环配置', () => {
    const config = normalizeQuickInputConfig([
      { id: '', content: 'AT', remark: '查询', enabled: false, delay: 2000 },
      { id: '', content: '01 FF', isHex: true },
      { id: 1, content: 'A' },
      { id: '1', content: 'B' },
    ])
    const items = config.groups[0].items
    expect(items.map(item => item.content)).toEqual(['AT', '01 FF', 'A', 'B'])
    expect(items[0]).toMatchObject({ name: '查询', lineEnding: 'inherit', shortcut: '' })
    expect(items[0]).not.toHaveProperty('enabled')
    expect(items[0]).not.toHaveProperty('delay')
    expect(items[1].isHex).toBe(true)
    expect(new Set(items.map(item => item.id)).size).toBe(4)
    expect(normalizeQuickInputConfig(config)).toEqual(config)
  })

  it('跨分组修复重复 ID 与重复快捷键，保留首个绑定', () => {
    const config = normalizeQuickInputConfig({
      version: 2,
      groups: [
        { id: 'same', name: 'A', items: [{ id: 'same', content: 'A', shortcut: 'Alt+Ctrl+q' }] },
        { id: 'same', name: 'B', items: [{ id: 'same', content: 'B', shortcut: 'Ctrl+Alt+Q' }, { content: 'C', shortcut: 'Ctrl+S' }] },
      ],
    })
    expect(new Set(config.groups.map(group => group.id)).size).toBe(2)
    expect(new Set(config.groups.flatMap(group => group.items).map(item => item.id)).size).toBe(3)
    expect(config.groups[0].items[0].shortcut).toBe('Ctrl+Alt+Q')
    expect(config.groups[1].items.map(item => item.shortcut)).toEqual(['', ''])
  })

  it('拒绝错误格式，不把非法数据当作空配置', () => {
    for (const value of [null, {}, { version: 3, groups: [] }, [{ content: 12 }], [null], { version: 2, groups: [{ name: 'A' }] }])
      expect(() => normalizeQuickInputConfig(value)).toThrow()
    expect(normalizeQuickInputConfig([]).groups[0].items).toEqual([])
    expect(normalizeQuickInputConfig({ version: 2, groups: [] }).groups).toHaveLength(1)
  })

  it('拒绝不完整字节和非法 HEX，允许多行文本与 HEX 空白', () => {
    for (const content of ['0', '0G', '01 2', '  '])
      expect(quickInputContentError({ content, isHex: true })).toBeTruthy()
    expect(quickInputContentError({ content: '01\n0a FF', isHex: true })).toBe('')
    expect(quickInputContentError({ content: 'AT\nAT+GMR', isHex: false })).toBe('')
  })

  it('键盘匹配大小写不敏感，组合输入不产生快捷键', () => {
    expect(quickInputShortcutFromEvent({ key: 'q', ctrlKey: true, altKey: true })).toBe('Ctrl+Alt+Q')
    expect(quickInputShortcutFromEvent({ key: 'Q', ctrlKey: true, altKey: true, isComposing: true })).toBe('')
    expect(quickInputShortcutFromEvent({ key: 'Control', ctrlKey: true })).toBe('')
    expect(isReservedQuickInputShortcut('Ctrl+S')).toBe(true)
    expect(isReservedQuickInputShortcut('Ctrl+Alt+Q')).toBe(false)
    expect(isReservedQuickInputShortcut('F5')).toBe(true)
  })
})
