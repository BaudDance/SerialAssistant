import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeQuickInputIds } from '../src/utils/quickInputIds'
import * as uuid from '../src/utils/uuid'

afterEach(() => vi.restoreAllMocks())

describe('快捷输入 ID 迁移', () => {
  it('修复空、缺失和重复 ID，保留有效 ID、内容和顺序', () => {
    const items = [
      { id: '', content: 'A', remark: '备注', enabled: true, delay: 500, isHex: true },
      { id: '', content: 'B' },
      { content: 'C' },
      { id: 'existing', content: 'D' },
      { id: 'existing', content: 'E' },
      { id: '   ', content: 'F' },
      { id: 7, content: 'G' },
    ]
    const result = normalizeQuickInputIds(items)
    expect(new Set(result.map(item => item.id)).size).toBe(items.length)
    expect(result.every(item => item.id !== '' && item.id !== undefined)).toBe(true)
    expect(result.map(({ id, ...fields }) => fields)).toEqual(items.map(({ id, ...fields }) => fields))
    expect(result[3].id).toBe('existing')
    expect(result[6].id).toBe(7)
    expect(items[0].id).toBe('')
    expect(normalizeQuickInputIds(result)).toEqual(result)
  })

  it('生成的 ID 避开后续记录中已有的 ID', () => {
    vi.spyOn(uuid, 'generateUUID').mockReturnValueOnce('reserved').mockReturnValueOnce('fresh')
    expect(normalizeQuickInputIds([{ id: '' }, { id: 'reserved' }])).toEqual([
      { id: 'fresh' },
      { id: 'reserved' },
    ])
  })

  it.each([null, {}, [null], ['invalid'], [[]]].map(items => ({ items })))('拒绝无效配置而不丢弃其中的记录：$items', ({ items }) => {
    expect(() => normalizeQuickInputIds(items)).toThrow('对象数组')
  })
})
