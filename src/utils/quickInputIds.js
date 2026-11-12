import { generateUUID } from './uuid'

function isValidId(id) {
  return (typeof id === 'string' && id.trim() !== '')
    || (typeof id === 'number' && Number.isFinite(id))
}

/**
 * 修复历史缓存或导入数据中的空、缺失和重复 ID，保留顺序及其他字段
 * @param {object[]} items 快捷输入记录
 * @returns {object[]} 带有唯一 ID 的记录副本
 */
export function normalizeQuickInputIds(items) {
  if (!Array.isArray(items) || items.some(item => !item || typeof item !== 'object' || Array.isArray(item)))
    throw new TypeError('快捷输入配置必须是对象数组')

  // 提前保留全部有效 ID，避免新 ID 与尚未遍历到的记录冲突。
  const reservedIds = new Set(items.map(item => item.id).filter(isValidId))
  const usedIds = new Set()
  return items.map((item) => {
    let id = item.id
    if (!isValidId(id) || usedIds.has(id)) {
      do {
        id = generateUUID()
      } while (reservedIds.has(id))
      reservedIds.add(id)
    }
    usedIds.add(id)
    return { ...item, id }
  })
}
