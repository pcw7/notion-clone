import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { clampPan, clampScale, fitScale, zoomTo } from './image-zoom.ts'

const natural = { w: 2000, h: 1000 }
const box = { w: 1000, h: 800 }

describe('image-zoom — 맞춤', () => {
  it('큰 그림은 칸에 맞춰 줄인다(좁은 쪽 기준)', () => {
    assert.equal(fitScale(natural, box), 0.5)
    assert.equal(fitScale({ w: 1000, h: 4000 }, box), 0.2)
  })
  it('작은 그림은 원본보다 키우지 않는다', () => {
    assert.equal(fitScale({ w: 100, h: 50 }, box), 1)
  })
  it('크기를 모르면(0) 1 — 나누기가 무한대가 되지 않는다', () => {
    assert.equal(fitScale({ w: 0, h: 0 }, box), 1)
    assert.equal(fitScale(natural, { w: 0, h: 0 }), 1)
  })
  it('배율은 맞춤과 400% 사이', () => {
    assert.equal(clampScale(0.1, 0.5), 0.5)
    assert.equal(clampScale(9, 0.5), 4)
    assert.equal(clampScale(2, 1), 2)
  })
})

describe('image-zoom — 가리킨 점과 한계', () => {
  it('배율을 바꿔도 가리킨 점 아래의 그림 점이 같다', () => {
    const view = { scale: 1, x: 0, y: 0 }
    const point = { x: 100, y: -50 }
    const next = zoomTo(view, 2, point, natural, box)
    const under = (v: { scale: number; x: number; y: number }) => [(point.x - v.x) / v.scale, (point.y - v.y) / v.scale]
    assert.deepEqual(under(next), under(view))
    assert.deepEqual(next, { scale: 2, x: -100, y: 50 })
  })
  it('가장자리가 칸 안으로 들어오지 않는다', () => {
    // 원본 크기: 가로 여유 (2000-1000)/2 = 500 · 세로 (1000-800)/2 = 100
    assert.deepEqual(clampPan({ scale: 1, x: 9999, y: -9999 }, natural, box), { scale: 1, x: 500, y: -100 })
  })
  it('칸보다 작은 쪽은 가운데 — 맞춤이면 옮겨지지 않는다', () => {
    assert.deepEqual(clampPan({ scale: 0.5, x: 30, y: 40 }, natural, box), { scale: 0.5, x: 0, y: 0 })
  })
  it('맞춤으로 돌아오면 자리도 가운데다', () => {
    assert.deepEqual(zoomTo({ scale: 2, x: 700, y: 300 }, 0, { x: 200, y: 100 }, natural, box), { scale: 0.5, x: 0, y: 0 })
  })
  it('크기가 0 이어도 NaN 이 없다', () => {
    const next = zoomTo({ scale: 1, x: 0, y: 0 }, 2, { x: 10, y: 10 }, { w: 0, h: 0 }, box)
    assert.deepEqual(next, { scale: 2, x: 0, y: 0 })
  })
})
