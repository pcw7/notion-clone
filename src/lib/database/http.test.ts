import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { placeOf } from './http.ts'

const VIEW = '7f8d1c1e-6d2b-4f0a-9c55-0a7b0f6f4a10'
// 속성 id 는 UUID 가 아니다(nanoid 21자)
const PROPERTY = 'pWLBJcL61d6OQcnLYuv6x'

describe('placeOf — 새 속성의 자리(HM-1)', () => {
  test('모양이 맞으면 그대로', () => {
    const place = { viewId: VIEW, propertyId: PROPERTY, side: 'left' }
    assert.deepEqual(placeOf(place), { place })
  })

  test('모양이 틀리면 없는 것이다 — 새 속성은 맨 뒤에 선다', () => {
    for (const raw of [
      undefined,
      null,
      'left',
      {},
      { viewId: VIEW, propertyId: PROPERTY },
      { viewId: VIEW, propertyId: PROPERTY, side: 'top' },
      { viewId: VIEW, propertyId: 1, side: 'left' },
      { viewId: 1, propertyId: PROPERTY, side: 'left' },
    ]) {
      assert.deepEqual(placeOf(raw), {}, JSON.stringify(raw))
    }
  })
})
