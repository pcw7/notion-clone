/**
 * 뷰 탭 끌기의 규칙 — §7 정리 10n-19 (F-04-01, DOM 없음)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 놓을 자리는 가운데를 넘은 탭의 다음 — 끌고 있는 탭을 뺀 나머지에서 가운데가 포인터보다 오른쪽인 첫 탭의 앞 · 없으면 맨 뒤(null)
 *   ② **제자리는 undefined** — 원래 칸 안에서 놓으면 보내지 않는다
 *   ③ 끌고 있는 탭은 후보가 아니다 — 자기 앞에 놓으라는 요청이 생기지 않는다
 *   ④ 줄의 x — 놓일 자리의 왼쪽 경계 · 맨 뒤면 마지막 탭의 오른쪽 · 제자리면 null
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { tabDropBefore, tabDropLineX, tabStepBefore, type TabBox } from './tab-drag.ts'

// 폭 100 의 탭 셋 — 가(0~100) · 나(100~200) · 다(200~300). 가운데는 50 · 150 · 250
const tabs: TabBox[] = [
  { id: 'a', left: 0, width: 100 },
  { id: 'b', left: 100, width: 100 },
  { id: 'c', left: 200, width: 100 },
]

describe('탭 끌기의 놓을 자리 (10n-19)', () => {
  test('① 가운데를 넘은 탭의 다음 · 없으면 맨 뒤', () => {
    assert.equal(tabDropBefore(tabs, 'c', 10), 'a', '다를 맨 앞으로')
    assert.equal(tabDropBefore(tabs, 'c', 120), 'b', '다를 가와 나 사이로(나의 가운데 150 전)')
    assert.equal(tabDropBefore(tabs, 'a', 160), 'c', '가를 나 뒤로(나의 가운데를 넘었다)')
    assert.equal(tabDropBefore(tabs, 'a', 290), null, '가를 맨 뒤로')
    assert.equal(tabDropBefore(tabs, 'a', 999), null, '오른쪽 밖도 맨 뒤')
    assert.equal(tabDropBefore(tabs, 'c', -50), 'a', '왼쪽 밖은 맨 앞')
  })

  test('② 제자리는 undefined', () => {
    assert.equal(tabDropBefore(tabs, 'b', 140), undefined, '나를 자기 칸 안에서')
    assert.equal(tabDropBefore(tabs, 'b', 60), undefined, '가의 가운데를 넘지 않았다 — 그대로 둘째')
    assert.equal(tabDropBefore(tabs, 'a', 20), undefined)
    assert.equal(tabDropBefore(tabs, 'c', 280), undefined)
    assert.equal(tabDropBefore(tabs, 'x', 10), undefined, '없는 탭')
  })

  test('③ 끌고 있는 탭은 후보가 아니다', () => {
    // 나(100~200)를 끌며 자기 가운데(150)를 넘은 160 — 자기 앞이 아니라 다의 앞(그대로 둘째 = 제자리)
    assert.equal(tabDropBefore(tabs, 'b', 160), undefined)
    assert.equal(tabDropBefore(tabs, 'b', 260), null, '다의 가운데를 넘으면 맨 뒤')
    assert.equal(tabDropBefore(tabs, 'b', 40), 'a', '가의 가운데 전이면 맨 앞')
  })

  test('④ 줄의 x', () => {
    assert.equal(tabDropLineX(tabs, 'c', 10), 0, '가의 왼쪽')
    assert.equal(tabDropLineX(tabs, 'a', 290), 300, '맨 뒤면 다의 오른쪽')
    assert.equal(tabDropLineX(tabs, 'b', 140), null, '제자리면 그리지 않는다')
  })
})

// ── 무리(OV-2) — 공유 탭 가 · 나 · 다 뒤에 내 나만 보는 탭 라 · 마. 다른 무리 위에서 놓아도 자기 무리의 끝에서 멈춘다 ──
const grouped: TabBox[] = [
  { id: 'a', left: 0, width: 100 },
  { id: 'b', left: 100, width: 100 },
  { id: 'c', left: 200, width: 100 },
  { id: 'x', left: 300, width: 100, personal: true },
  { id: 'y', left: 400, width: 100, personal: true },
]

describe('탭 끌기는 무리를 넘지 않는다 (OV-2)', () => {
  test('⑤ 공유 탭을 개인 탭 위에서 놓으면 공유 무리의 맨 뒤(null) — 개인 탭 앞이 아니다', () => {
    // 가를 끌어 y(400~500) 위(450)에 놓았다 — 서버가 받는 `before` 는 null(공유 무리의 끝)이지 x · y 의 id 가 아니다
    assert.equal(tabDropBefore(grouped, 'a', 450), null)
    assert.equal(tabDropBefore(grouped, 'a', 999), null)
    // 나를 끌어 개인 탭 사이에 놓아도 마찬가지
    assert.equal(tabDropBefore(grouped, 'b', 350), null, '나를 맨 뒤(다 뒤)로')
  })

  test('⑥ 개인 탭을 공유 탭 위에서 놓으면 개인 무리의 맨 앞 — 공유 탭의 앞이 아니다', () => {
    // y 를 끌어 가(0~100) 위(10)에 놓았다 — 개인 무리의 맨 앞(x 의 앞)
    assert.equal(tabDropBefore(grouped, 'y', 10), 'x')
    assert.equal(tabDropBefore(grouped, 'y', 250), 'x')
    // x 는 이미 개인 무리의 맨 앞 — 제자리
    assert.equal(tabDropBefore(grouped, 'x', 10), undefined)
  })

  test('⑦ 놓을 자리로 돌려주는 id 는 늘 끌고 있는 탭과 같은 무리의 것이다(돌려주는 모든 자리를 훑는다)', () => {
    for (const dragged of grouped) {
      const same = new Set(grouped.filter((t) => (t.personal === true) === (dragged.personal === true)).map((t) => t.id))
      for (let x = -50; x <= 600; x += 10) {
        const before = tabDropBefore(grouped, dragged.id, x)
        if (typeof before === 'string') assert.ok(same.has(before), `${dragged.id} 를 x=${x} 에 놓았더니 다른 무리의 ${before} 앞이다`)
      }
    }
  })

  test('⑧ 줄의 x 도 무리 안에서 멈춘다', () => {
    assert.equal(tabDropLineX(grouped, 'a', 450), 300, '공유 탭을 개인 탭 위에서 — 다의 오른쪽(= 공유 무리의 끝)')
    assert.equal(tabDropLineX(grouped, 'y', 10), 300, '개인 탭을 공유 탭 위에서 — x 의 왼쪽(= 개인 무리의 맨 앞)')
    assert.equal(tabDropLineX(grouped, 'x', 10), null, '이미 맨 앞이면 줄이 없다')
  })

  test('⑨ 메뉴의 한 칸 옮기기 — 무리의 끝이면 undefined(항목이 서지 않는다) · 오른쪽의 맨 뒤는 null', () => {
    // 공유 가 · 나 · 다
    assert.equal(tabStepBefore(grouped, 'a', -1), undefined, '가는 왼쪽이 없다')
    assert.equal(tabStepBefore(grouped, 'b', -1), 'a')
    assert.equal(tabStepBefore(grouped, 'a', 1), 'c', '가를 나 뒤로 = 다의 앞')
    assert.equal(tabStepBefore(grouped, 'b', 1), null, '나를 다 뒤로 = 공유 무리의 맨 뒤(null) — 개인 탭 x 의 앞이 아니다')
    assert.equal(tabStepBefore(grouped, 'c', 1), undefined, '다는 공유 무리의 끝 — 오른쪽에 개인 탭이 있어도 갈 곳이 없다')
    // 개인 x · y
    assert.equal(tabStepBefore(grouped, 'x', -1), undefined, 'x 는 개인 무리의 맨 앞 — 왼쪽의 공유 탭으로 가지 않는다')
    assert.equal(tabStepBefore(grouped, 'y', -1), 'x')
    assert.equal(tabStepBefore(grouped, 'x', 1), null, 'x 를 y 뒤로 = 개인 무리의 맨 뒤')
    assert.equal(tabStepBefore(grouped, 'y', 1), undefined)
    assert.equal(tabStepBefore(grouped, 'nope', 1), undefined, '없는 탭')
  })

  test('⑩ 개인 탭이 없으면 전과 같다 — 한 줄로 늘어선 탭을 그대로 옮긴다', () => {
    assert.equal(tabStepBefore(tabs, 'a', 1), 'c')
    assert.equal(tabStepBefore(tabs, 'b', 1), null)
    assert.equal(tabStepBefore(tabs, 'c', 1), undefined)
    assert.equal(tabStepBefore(tabs, 'c', -1), 'b')
  })
})
