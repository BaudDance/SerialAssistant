import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const fontPath = resolve(process.cwd(), 'public/fonts/SarasaMonoSC-Regular-1.0.43.woff2')
const licensePath = resolve(process.cwd(), 'public/fonts/SarasaGothic-OFL.txt')

describe('内置收发字体资产', () => {
  it('应该保留固定版本和校验值', () => {
    const font = readFileSync(fontPath)
    const digest = createHash('sha256').update(font).digest('hex')

    expect(font.subarray(0, 4).toString()).toBe('wOF2')
    expect(font.byteLength).toBe(5_360_176)
    expect(digest).toBe('adaac9cbf8285d617ee361185112215d81d765294ed975f8515fe6c2347944f5')
  })

  it('应该随字体分发 OFL 许可证', () => {
    expect(readFileSync(licensePath, 'utf8')).toContain('SIL Open Font License, Version 1.1')
  })
})
