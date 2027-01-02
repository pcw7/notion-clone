// 붙인 뷰의 화면 권한을 동작마다 가른다(N-2 · F-04-13) — 순수 모듈.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { DatabaseAccess } from './database.ts'
import { NO_DATABASE_ACCESS, canEditRowLayout, canLayoutOf, canSetDefaultOf, splitLinkedAccess, viewAccessOf } from './linked-access.ts'

const FULL: DatabaseAccess = { canViewAllRows: true, canEditContent: true, canCreateRows: true, canEditStructure: true }
const VIEW_ONLY: DatabaseAccess = { canViewAllRows: true, canEditContent: false, canCreateRows: false, canEditStructure: false }
const CONTENT: DatabaseAccess = { canViewAllRows: true, canEditContent: true, canCreateRows: true, canEditStructure: false }

test('행 레이아웃 편집(DH-1) — 구조 권한이 있고 속성 묶음에 설 것이 있어야 선다', () => {
  assert.equal(canEditRowLayout(FULL, [{ type: 'title' }, { type: 'number' }]), true)
  assert.equal(canEditRowLayout(CONTENT, [{ type: 'title' }, { type: 'number' }]), false)
  assert.equal(canEditRowLayout(FULL, [{ type: 'title' }, { type: 'rollup' }]), false)
})

describe('붙인 뷰의 권한 — 동작마다 (N-2)', () => {
  test('소유한 소스의 뷰 — 둘 다 그릇의 것', () => {
    const split = splitLinkedAccess(CONTENT, null)
    assert.equal(split.access, CONTENT)
    assert.deepEqual(split.viewAccess, { canEditContent: true, canEditStructure: false })
  })

  test('★ 그릇은 볼 수만 있고 원본은 고칠 수 있다 — 칸 · 행은 열리고 뷰 안의 차례 · 설정은 닫힌다(§7 의 과소 표시를 고친다)', () => {
    const split = splitLinkedAccess(VIEW_ONLY, FULL)
    assert.equal(split.access, FULL)
    assert.deepEqual(split.viewAccess, { canEditContent: false, canEditStructure: false })
  })

  test('★ 그릇은 고칠 수 있고 원본은 볼 수만 있다 — 칸 · 행은 닫히고 뷰 안의 차례 · 설정은 열린다', () => {
    const split = splitLinkedAccess(FULL, VIEW_ONLY)
    assert.equal(split.access, VIEW_ONLY)
    assert.deepEqual(split.viewAccess, { canEditContent: true, canEditStructure: true })
  })

  test('원본을 볼 수 없다 — 모두 닫힌다', () => {
    const split = splitLinkedAccess(FULL, 'hidden')
    assert.deepEqual(split.access, NO_DATABASE_ACCESS)
    assert.deepEqual(split.viewAccess, { canEditContent: false, canEditStructure: false })
  })

  test('viewAccessOf 는 둘만 남긴다', () => {
    assert.deepEqual(viewAccessOf(CONTENT), { canEditContent: true, canEditStructure: false })
  })
})

// ── 나만 보는 뷰(OV-2 · 정본 [보강 OV-2] ①) — 이 뷰의 설정과 표의 구조를 가른다 ──────────────────
// 잠금은 서버 화면이 구조 권한을 이미 내려 둔 값(`{ ...access, canEditStructure: false }`)으로 넘긴다 — 여기서도 그렇게 만든다.
const locked = (access: DatabaseAccess): DatabaseAccess => ({ ...access, canEditStructure: false })

/** 한 줄 — 부품이 묻는 다섯 가지. */
function asked(split: ReturnType<typeof splitLinkedAccess>) {
  return {
    viewSettings: split.viewAccess.canEditStructure,
    order: split.viewAccess.canEditContent,
    layout: canLayoutOf(split.access, split.viewAccess),
    setDefault: canSetDefaultOf(split.viewAccess),
    structure: split.access.canEditStructure,
    values: split.access.canEditContent,
  }
}

describe('나만 보는 뷰의 권한 — 공유/개인 × 볼 수만/구조 × 잠김 × 붙인 소스 (OV-2)', () => {
  const cases: readonly {
    readonly name: string
    readonly container: DatabaseAccess
    readonly original?: DatabaseAccess | 'hidden'
    readonly shared: ReturnType<typeof asked>
    readonly personal: ReturnType<typeof asked>
  }[] = [
    {
      name: '볼 수만 있다',
      container: VIEW_ONLY,
      shared: { viewSettings: false, order: false, layout: false, setDefault: false, structure: false, values: false },
      // ★ 뷰의 설정 · 같은 그룹의 손 순서 · 열 모양은 열리고, 구조 · 값은 그대로 닫힌다 · 기본 템플릿은 서지 않는다
      personal: { viewSettings: true, order: true, layout: true, setDefault: false, structure: false, values: false },
    },
    {
      name: '내용을 고칠 수 있다(구조는 아니다)',
      container: CONTENT,
      shared: { viewSettings: false, order: true, layout: false, setDefault: false, structure: false, values: true },
      personal: { viewSettings: true, order: true, layout: true, setDefault: false, structure: false, values: true },
    },
    {
      name: '구조를 고칠 수 있다',
      container: FULL,
      shared: { viewSettings: true, order: true, layout: true, setDefault: true, structure: true, values: true },
      // 구조를 고쳐도 개인 뷰의 기본 템플릿은 못 정한다(모두의 설정)
      personal: { viewSettings: true, order: true, layout: true, setDefault: false, structure: true, values: true },
    },
    {
      name: '잠긴 데이터베이스(구조를 고칠 수 있던 사람)',
      container: locked(FULL),
      shared: { viewSettings: false, order: true, layout: false, setDefault: false, structure: false, values: true },
      // ★ 잠겨도 내 뷰의 설정은 열린다 — 모두가 보는 구조가 아니다
      personal: { viewSettings: true, order: true, layout: true, setDefault: false, structure: false, values: true },
    },
    {
      name: '붙인 소스 — 그릇은 볼 수만 있고 원본은 구조까지 고친다',
      container: VIEW_ONLY,
      original: FULL,
      shared: { viewSettings: false, order: false, layout: false, setDefault: false, structure: true, values: true },
      personal: { viewSettings: true, order: true, layout: true, setDefault: false, structure: true, values: true },
    },
    {
      name: '붙인 소스 — 그릇은 구조를 고치고 원본은 볼 수만 있다',
      container: FULL,
      original: VIEW_ONLY,
      shared: { viewSettings: true, order: true, layout: false, setDefault: true, structure: false, values: false },
      // 내 뷰의 설정은 열리되 값 · 구조는 원본의 것이라 닫혀 있다(다른 칼럼으로 옮기는 카드도 못 놓는다)
      personal: { viewSettings: true, order: true, layout: true, setDefault: false, structure: false, values: false },
    },
    {
      name: '붙인 소스 — 원본의 잠금',
      container: FULL,
      original: locked(FULL),
      shared: { viewSettings: true, order: true, layout: false, setDefault: true, structure: false, values: true },
      personal: { viewSettings: true, order: true, layout: true, setDefault: false, structure: false, values: true },
    },
  ]

  for (const c of cases) {
    test(`${c.name} — 공유 뷰는 전과 같고 개인 뷰는 이 뷰의 설정만 열린다`, () => {
      const original = c.original ?? null
      assert.deepEqual(asked(splitLinkedAccess(c.container, original)), c.shared, '공유 뷰')
      assert.deepEqual(asked(splitLinkedAccess(c.container, original, true)), c.personal, '개인 뷰')
    })
  }

  test('★ 공유 뷰의 `viewAccess` 는 전과 같은 모양이다 — 새 키가 없다(지금 규칙 그대로 읽는다)', () => {
    assert.deepEqual(splitLinkedAccess(FULL, null).viewAccess, { canEditContent: true, canEditStructure: true })
    assert.deepEqual(splitLinkedAccess(FULL, null, false).viewAccess, { canEditContent: true, canEditStructure: true })
  })

  test('★ 원본을 볼 수 없으면 개인 뷰여도 모두 닫힌다(열리지 않는 뷰다)', () => {
    const split = splitLinkedAccess(FULL, 'hidden', true)
    assert.deepEqual(split.access, NO_DATABASE_ACCESS)
    assert.deepEqual(asked(split), { viewSettings: false, order: false, layout: false, setDefault: false, structure: false, values: false })
  })

  test('개인 뷰가 열어 주는 것은 내용 권한(`access`)이 아니다 — 같은 객체가 그대로 간다', () => {
    const split = splitLinkedAccess(VIEW_ONLY, null, true)
    assert.equal(split.access, VIEW_ONLY)
  })

  test('권한 없는 부품(viewAccess 를 못 받은 행 페이지 · 템플릿)은 `access` 를 그대로 읽는다 — 새 키가 없어도 같은 답', () => {
    assert.equal(canLayoutOf(FULL, FULL), true)
    assert.equal(canLayoutOf(VIEW_ONLY, VIEW_ONLY), false)
    assert.equal(canSetDefaultOf(FULL), true)
    assert.equal(canSetDefaultOf(VIEW_ONLY), false)
  })
})
