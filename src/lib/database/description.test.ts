import { test } from 'node:test'
import assert from 'node:assert/strict'

import { databaseTrail, sameTrail } from '../block/breadcrumb.ts'
import { descriptionSignature, normalizeDatabaseDescription, withServerDescriptions } from './description.ts'

test('★ 설명의 다듬기 — 줄 끝 · NUL · 앞뒤 공백(0218 의 CHECK 가 거부하는 것까지) · 빈 글은 없음', () => {
  const of = (raw: unknown) => normalizeDatabaseDescription(raw)
  assert.deepEqual(of('  가 나\r\n다\r라  '), { ok: true, value: '가 나\n다\n라' })
  assert.deepEqual(of('\u001c\u0085\u3000 안\u0000 \ufeff'), { ok: true, value: '안' })
  for (const empty of [null, '', '   \n ']) assert.deepEqual(of(empty), { ok: true, value: null })
  assert.deepEqual(of('가'.repeat(2000)), { ok: true, value: '가'.repeat(2000) })
  assert.deepEqual(of(`  ${'가'.repeat(2000)}  `), { ok: true, value: '가'.repeat(2000) }, '다듬은 길이로 센다')
  for (const bad of ['가'.repeat(2001), 1, {}, undefined]) assert.deepEqual(of(bad), { ok: false }, String(bad).slice(0, 10))
})

test('서버가 새로 준 설명만 옮긴다 — 달라진 것이 없으면 그 배열 그대로', () => {
  const current: { propertyId: string; description?: string; width: number }[] = [
    { propertyId: 'a', description: '옛', width: 10 },
    { propertyId: 'b', width: 20 },
  ]
  assert.equal(withServerDescriptions(current, current), current)
  const next = withServerDescriptions(current, [{ propertyId: 'a' }, { propertyId: 'b', description: '새' }, { propertyId: 'c', description: '남' }])
  assert.deepEqual(next.map((c) => [c.propertyId, c.description, c.width]), [['a', undefined, 10], ['b', '새', 20]])
  assert.notEqual(descriptionSignature(current), descriptionSignature(next))
})

test('★ 데이터베이스 화면의 경로는 설명을 싣고, 설명만 바뀌어도 다른 줄이다', () => {
  const trail = (description: string | null) =>
    databaseTrail({ workspaceId: 'w', ancestors: [], database: { id: 'd', name: '표', icon: null, description } })
  assert.equal(trail('설명').at(-1)!.description, '설명')
  assert.equal('description' in trail(null).at(-1)!, false)
  assert.equal(sameTrail(trail('설명'), trail('설명')), true)
  assert.equal(sameTrail(trail('설명'), trail('고침')), false)
  assert.equal(sameTrail(trail('설명'), trail(null)), false)
})
