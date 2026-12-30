/**
 * 남이 보낸 적대적 `synced_from` — SF-1 (F-05-01 · F-01-11 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 SB-0] · [보강 SF-1] · DB CHECK `ck_synced_from_shape`(0155)
 *
 * 협업 참여자는 Y attr 에 아무 값이나 쓸 수 있다. `synced_from` 에 모양이 틀린 값이 실려도
 *   ① 그 update 는 받아들여지고(거부하지 않는다)
 *   ② 같은 update 에 함께 실은 정상 편집(다른 문단의 글자)이 저장되며
 *   ③ 투영된 행이 CHECK 를 지키고(다른 타입에는 키가 남지 않는다) · 다음 편집도 투영된다.
 *
 *   ⓐ 원본(자식 있음)에 키 추가 · ⓑ 사본의 값을 적대값으로 · ⓒ 다른 타입(문단 · 제목 · 이미지)의 props ·
 *   ⓓ props 자체가 객체가 아님(0 · []) · ⓔ 다른 키와 함께(url · caption · synced_from)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { Transaction } from '@tiptap/pm/state'
import type { Node as PmNode } from '@tiptap/pm/model'

import { appendDocUpdate } from '../block/body-write.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { assertBodyMatchesYDoc } from '../testing/body-invariant.ts'
import { changesSince, contentElementOf, edit, findBlock, peer } from '../testing/collab-peers.ts'
import { probeDatabase, makeFixture, type Fixture } from '../testing/db-fixtures.ts'
import { loadDocState } from './doc-store.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let fx: Fixture

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

// ── 도우미 ────────────────────────────────────────────────────────────

const para = (id: string, text: string): EditorBlock => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })

type Ids = { page: string; original: string; copy: string; para: string; heading: string; image: string; target: string }

/** 원본(자식 하나) · 그 사본 · 문단 · 제목 · 이미지 · 편집 표적 문단이 든 페이지. */
async function makePage(): Promise<Ids> {
  const ids = { original: randomUUID(), copy: randomUUID(), para: randomUUID(), heading: randomUUID(), image: randomUUID(), target: randomUUID() }
  const blocks: EditorBlock[] = [
    { id: ids.original, type: SYNCED_BLOCK_TYPE, title: [], properties: {}, format: {}, children: [para(randomUUID(), '원본의 글')] },
    { id: ids.copy, type: SYNCED_BLOCK_TYPE, title: [], properties: { synced_from: ids.original }, format: {}, children: [] },
    para(ids.para, '문단'),
    { id: ids.heading, type: 'heading_1', title: [textRun('제목')], properties: {}, format: {}, children: [] },
    { id: ids.image, type: 'image', title: [], properties: {}, format: {}, children: [] },
    para(ids.target, '표적'),
  ]
  const page = (await createPage(fx.owner.ctx, { title: titleFromPlainText(`SF-1 ${randomUUID().slice(0, 8)}`) })).id
  const saved = await savePageBody(fx.owner.ctx, page, { blocks })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  return { page, ...ids }
}

const insertAt = (blockId: string, offset: number, text: string) => (tr: Transaction, doc: PmNode) => {
  tr.insertText(text, findBlock(doc, blockId).pos + 2 + offset)
}

/** 적대값 — 자기 id 는 쓰는 블록마다 다르다. */
const HOSTILE: readonly [string, (ownId: string) => unknown][] = [
  ['{}', () => ({})],
  ['[]', () => []],
  ['0', () => 0],
  ['null', () => null],
  ['true', () => true],
  ["'not-a-uuid'", () => 'not-a-uuid'],
  ['대문자 uuid', () => randomUUID().toUpperCase()],
  ['자기 id', (id) => id],
  ['{"toString":1}', () => ({ toString: 1 })],
]

type Place = { name: string; pick: (ids: Ids) => string; props: (v: unknown, current: unknown) => unknown }
const merged = (current: unknown, add: Record<string, unknown>): unknown =>
  typeof current === 'object' && current !== null && !Array.isArray(current) ? { ...(current as object), ...add } : add

const PLACES: readonly Place[] = [
  { name: 'ⓐ 원본(자식 있음)', pick: (i) => i.original, props: (v, c) => merged(c, { synced_from: v }) },
  { name: 'ⓑ 사본의 값', pick: (i) => i.copy, props: (v) => ({ synced_from: v }) },
  { name: 'ⓒ 문단', pick: (i) => i.para, props: (v, c) => merged(c, { synced_from: v }) },
  { name: 'ⓒ 제목', pick: (i) => i.heading, props: (v, c) => merged(c, { synced_from: v }) },
  { name: 'ⓒ 이미지', pick: (i) => i.image, props: (v, c) => merged(c, { synced_from: v }) },
  { name: 'ⓔ 다른 키와 함께(이미지)', pick: (i) => i.image, props: (v) => ({ url: v, caption: v, synced_from: v }) },
  { name: 'ⓔ 다른 키와 함께(사본)', pick: (i) => i.copy, props: (v) => ({ url: v, caption: v, synced_from: v }) },
  { name: 'ⓔ 다른 키와 함께(원본)', pick: (i) => i.original, props: (v) => ({ url: v, caption: v, synced_from: v }) },
]

/** 참여자 한 명이 `props` 를 직접 쓰고 같은 update 에 다른 문단의 글자를 싣는다. */
async function hostileUpdate(ids: Ids, blockId: string, props: unknown, text: string) {
  const loaded = await loadDocState(fx.owner.ctx, ids.page)
  assert.ok(loaded.ok)
  const base = loaded.value.ydoc
  const client = peer(base, 4100 + Math.floor(Math.random() * 1000))
  edit(client, insertAt(ids.target, 0, text))
  contentElementOf(client, blockId).setAttribute('props', props as never)
  return changesSince(client, base)
}

const titleOf = async (id: string): Promise<string> => {
  const [row] = await query<{ properties: { title?: { plain_text: string }[] } }>(`SELECT properties FROM block WHERE id = $1`, [id])
  return (row?.properties.title ?? []).map((r) => r.plain_text).join('')
}

/** 이 페이지에서 `synced_from` 이 남은 행은 모두 CHECK 모양이다(DB 도 지키지만 투영이 그 전에 고쳤는지 눈으로 본다). */
async function assertRowsShaped(page: string): Promise<void> {
  const bad = await query<{ id: string; type: string }>(
    `SELECT id, type FROM block WHERE ancestor_path @> ARRAY[$1]::uuid[] AND properties ? 'synced_from'
       AND NOT (type = 'synced_block' AND jsonb_typeof(properties -> 'synced_from') = 'string'
                AND properties ->> 'synced_from' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND properties ->> 'synced_from' <> id::text)`,
    [page],
  )
  assert.deepEqual(bad, [])
}

describe('남이 보낸 적대적 synced_from — update 가 받아들여지고 정상 편집이 저장된다', () => {
  for (const place of PLACES) {
    for (const [label, make] of HOSTILE) {
      test(`${place.name} · ${label}`, async (t) => {
        if (skipReason) return t.skip(skipReason)
        const ids = await makePage()
        const blockId = place.pick(ids)
        const loaded = await loadDocState(fx.owner.ctx, ids.page)
        assert.ok(loaded.ok)
        const current = contentElementOf(loaded.value.ydoc, blockId).getAttribute('props')
        const update = await hostileUpdate(ids, blockId, place.props(make(blockId), current), '정상편집')

        const result = await appendDocUpdate(fx.owner.ctx, ids.page, update, { origin: 'editor' })
        assert.ok(result.ok, JSON.stringify(result))
        assert.equal(await titleOf(ids.target), '정상편집표적', '같은 update 의 정상 편집이 저장되지 않았다')
        await assertRowsShaped(ids.page)
        await assertBodyMatchesYDoc(fx.owner.ctx, ids.page)

        // 다음 편집도 받아들여진다
        const again = await loadDocState(fx.owner.ctx, ids.page)
        assert.ok(again.ok)
        const client = peer(again.value.ydoc, 5200)
        edit(client, insertAt(ids.target, 0, '뒤'))
        const next = await appendDocUpdate(fx.owner.ctx, ids.page, changesSince(client, again.value.ydoc), { origin: 'editor' })
        assert.ok(next.ok, JSON.stringify(next))
        assert.equal(await titleOf(ids.target), '뒤정상편집표적')
        t.diagnostic(`repair=${result.ok && result.repair !== null}`)
      })
    }
  }
})

describe('ⓓ props 자체가 객체가 아닌 동기화 블록', () => {
  for (const [label, value] of [['0', 0], ['[]', []], ['null', null], ["'text'", 'text']] as const) {
    for (const place of ['original', 'copy'] as const) {
      test(`${place} · props=${label}`, async (t) => {
        if (skipReason) return t.skip(skipReason)
        const ids = await makePage()
        const update = await hostileUpdate(ids, ids[place], value, '정상편집')
        const result = await appendDocUpdate(fx.owner.ctx, ids.page, update, { origin: 'editor' })
        assert.ok(result.ok, JSON.stringify(result))
        assert.equal(await titleOf(ids.target), '정상편집표적', '같은 update 의 정상 편집이 저장되지 않았다')
        await assertRowsShaped(ids.page)
        await assertBodyMatchesYDoc(fx.owner.ctx, ids.page)
      })
    }
  }
})

describe('모든 블록에 한꺼번에(AT-1 e2e 의 poison 모양) — 표 · 열 · 단추 · 코드 · 동기화 블록', () => {
  const KEYS = ['url', 'caption', 'language', 'checked', 'icon', 'label', 'expression', 'cells', 'has_column_header', 'source', 'synced_from']
  for (const [label, make] of HOSTILE) {
    test(`전부 { …키들, synced_from: ${label} }`, async (t) => {
      if (skipReason) return t.skip(skipReason)
      const mk = (type: string, properties: Record<string, unknown> = {}, children: EditorBlock[] = [], text = ''): EditorBlock => ({
        id: randomUUID(), type: type as never, title: text === '' ? [] : [textRun(text)], properties, format: {}, children,
      })
      const original = randomUUID()
      const target = randomUUID()
      const blocks: EditorBlock[] = [
        mk('code', { language: 'python' }, [], 'print(1)'),
        mk('button', { label: '단추' }),
        mk('equation', { expression: 'x^2' }),
        mk('column_list', {}, [mk('column', {}, [mk('paragraph', {}, [], '왼쪽')]), mk('column', {}, [mk('paragraph', {}, [], '오른쪽')])]),
        mk('table', { has_column_header: true }, [mk('table_row', { cells: [[textRun('가')], [textRun('나')]] })]),
        { ...mk('synced_block', {}, [mk('paragraph', {}, [], '원본 안')]), id: original },
        { ...mk('synced_block', { synced_from: original }), id: randomUUID() },
        { ...mk('paragraph', {}, [], '표적'), id: target },
      ]
      const page = (await createPage(fx.owner.ctx, { title: titleFromPlainText(`SF-1 전부 ${randomUUID().slice(0, 8)}`) })).id
      const saved = await savePageBody(fx.owner.ctx, page, { blocks })
      assert.equal(saved.ok, true, JSON.stringify(saved))

      const loaded = await loadDocState(fx.owner.ctx, page)
      assert.ok(loaded.ok)
      const base = loaded.value.ydoc
      const client = peer(base, 6100)
      edit(client, insertAt(target, 0, '정상편집'))
      const ids: string[] = []
      const collect = (list: readonly EditorBlock[]) => { for (const b of list) { if (b.id !== target) ids.push(b.id); collect(b.children ?? []) } }
      collect(blocks)
      let poisoned = 0
      for (const id of ids) {
        const value = make(id)
        let element
        try {
          element = contentElementOf(client, id)
        } catch {
          continue // 표 행처럼 컨테이너가 없는 노드
        }
        element.setAttribute('props', Object.fromEntries(KEYS.map((k) => [k, value])) as never)
        poisoned += 1
      }
      assert.ok(poisoned >= 8, `적대값을 쓴 블록이 너무 적다: ${poisoned}`)
      const result = await appendDocUpdate(fx.owner.ctx, page, changesSince(client, base), { origin: 'editor' })
      assert.ok(result.ok, JSON.stringify(result))
      assert.equal(await titleOf(target), '정상편집표적')
      await assertRowsShaped(page)
      await assertBodyMatchesYDoc(fx.owner.ctx, page)
    })
  }
})
