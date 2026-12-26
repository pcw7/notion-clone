/**
 * 페이지 본문 저장 — 프로젝터 (판결 X-1 / X-3 / X-6)
 *
 * 이 파일이 지키는 것 다섯 가지. 전부 조용히 깨지는 종류다.
 *
 *   ① 왕복 무손실 — 저장한 문서를 다시 읽으면 같아야 한다
 *   ② 안 바뀌면 안 쓴다 — 같은 문서를 두 번 저장하면 두 번째는 쓰기 0건
 *   ③ 순서를 맞바꿔도 UNIQUE 에 걸리지 않는다 (지연 불가 제약 + 임시 키)
 *   ④ 낡은 문서가 하위 페이지를 지우지 못한다
 *   ⑤ 문서의 참조가 페이지를 만들거나 옮기지 못한다 — 이 본문의 살아 있는 하위 페이지가 아닌 참조는 빼고 저장한다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, createBareWorkspace, joinAs, type Fixture } from '../testing/db-fixtures.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { loadPageBody, savePageBody } from './save-page-body.ts'
import { textRun } from '../contracts/rich-text.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import type { BlockType } from './types.ts'
import { asBlockId, type BlockId } from '../ids.ts'
import { query } from '../db/pool.ts'
import { assertBodyMatchesYDoc } from '../testing/body-invariant.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { canViewPage } from '../permissions/effective.ts'
import { listPageTree } from './page-tree.ts'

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
  }
})

function blk(type: BlockType, text = '', children: EditorBlock[] = []): EditorBlock {
  return { id: randomUUID(), type, title: text === '' ? [] : [textRun(text)], children }
}

/** 문서를 [타입, 텍스트, 자식] 로 납작하게 만들어 비교하기 쉽게. */
function shape(doc: EditorDoc): unknown {
  const walk = (blocks: readonly EditorBlock[]): unknown =>
    blocks.map((b) => [b.type, b.title[0]?.plain_text ?? '', walk(b.children ?? [])])
  return walk(doc.blocks)
}

async function newPage(title = '본문 테스트'): Promise<BlockId> {
  const page = await createPage(fx.owner.ctx, { title: titleFromPlainText(title) })
  return page.id
}

describe('savePageBody — 왕복', () => {
  test('저장한 문서를 다시 읽으면 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()

    const doc: EditorDoc = {
      blocks: [
        blk('heading_1', '제목'),
        blk('bulleted_list_item', '항목', [blk('paragraph', '자식'), blk('paragraph', '자식2')]),
        blk('divider'),
        blk('to_do', '할 일'),
      ],
    }

    const saved = await savePageBody(fx.owner.ctx, pageId, doc)
    assert.ok(saved.ok, JSON.stringify(saved))

    const loaded = await loadPageBody(fx.owner.ctx, pageId)
    assert.ok(loaded)
    assert.deepEqual(shape(loaded.doc), shape(doc))
    // id 도 보존된다 — 클라이언트가 만든 id 가 정본이다.
    assert.deepEqual(
      loaded.doc.blocks.map((b) => b.id),
      doc.blocks.map((b) => b.id),
    )
  })

  test('빈 페이지의 본문은 빈 배열이다 — 서버가 문단을 만들어 두지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const loaded = await loadPageBody(fx.owner.ctx, await newPage())
    assert.deepEqual(loaded?.doc.blocks, [])
  })

  test('to_do 의 checked 같은 properties 가 보존된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const todo: EditorBlock = { ...blk('to_do', '완료'), properties: { checked: true } }

    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [todo] })).ok)
    const loaded = await loadPageBody(fx.owner.ctx, pageId)
    assert.equal(loaded?.doc.blocks[0].properties?.checked, true)
  })

  test('모르는 타입이 왕복에서 살아남는다 (F-01-02)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const exotic: EditorBlock = {
      id: randomUUID(),
      type: 'meeting_notes' as BlockType,
      title: [],
      properties: { url: 'https://example.com/a.pdf' },
    }

    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [exotic] })).ok)
    const loaded = await loadPageBody(fx.owner.ctx, pageId)
    const back = loaded?.doc.blocks[0]

    assert.equal(back?.type, 'unsupported')
    assert.equal(back?.properties?.original_type, 'meeting_notes')
    assert.deepEqual(back?.properties?.original_properties, { url: 'https://example.com/a.pdf' })
  })
})

describe('savePageBody — 본문의 정본은 Y.Doc (X-1 · CRDT 4b)', () => {
  const logCount = async (pageId: string): Promise<string> =>
    (await query<{ n: string }>(`SELECT count(*) AS n FROM doc_update WHERE page_id = $1`, [pageId]))[0].n

  test('★ 저장하면 Y.Doc 에 쌓이고 행은 그 투영이다 · 같은 문서를 다시 저장하면 쌓지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const doc: EditorDoc = {
      blocks: [blk('heading_1', '제목'), blk('toggle', '토글', [blk('paragraph', '안')]), blk('to_do', '할 일')],
    }

    assert.ok((await savePageBody(fx.owner.ctx, pageId, doc)).ok)
    await assertBodyMatchesYDoc(fx.owner.ctx, pageId)
    const logged = await logCount(pageId)

    assert.ok((await savePageBody(fx.owner.ctx, pageId, doc)).ok)
    assert.equal(await logCount(pageId), logged, '바뀐 것 없는 저장이 로그에 쌓였다')
  })

  test('★ 거부된 저장은 Y.Doc 에 아무것도 쌓지 않는다 — 자식 페이지를 빠뜨린 낡은 문서', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const child = await createPage(fx.owner.ctx, { parentPageId: pageId })
    const before = await logCount(pageId)

    const result = await savePageBody(fx.owner.ctx, pageId, { blocks: [blk('paragraph', '하위 페이지가 없는 낡은 문서')] })
    assert.equal(result.ok, false)
    assert.equal(await logCount(pageId), before, '거부됐는데 로그에 쌓였다')
    assert.deepEqual((await assertBodyMatchesYDoc(fx.owner.ctx, pageId)).blocks.map((b) => b.id), [child.id])
  })
})

describe('savePageBody — 안 바뀌면 안 쓴다 (§9-Q1 쓰기 증폭)', () => {
  test('같은 문서를 두 번 저장하면 두 번째는 쓰기 0건이고 version 도 안 오른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const doc: EditorDoc = { blocks: [blk('paragraph', '가'), blk('paragraph', '나')] }

    const first = await savePageBody(fx.owner.ctx, pageId, doc)
    assert.ok(first.ok)
    assert.equal(first.writes.inserted, 2)

    const second = await savePageBody(fx.owner.ctx, pageId, doc)
    assert.ok(second.ok)
    assert.deepEqual(second.writes, { inserted: 0, updated: 0, deleted: 0, reordered: 0 })
    // version 은 검색 인덱스의 external version 이다 [X-6].
    // 내용이 같은데 올리면 인덱서가 같은 페이지를 계속 다시 읽는다.
    assert.equal(second.version, first.version)
  })

  test('한 블록만 고치면 한 행만 쓴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const a = blk('paragraph', '가')
    const b = blk('paragraph', '나')
    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [a, b] })).ok)

    const edited = await savePageBody(fx.owner.ctx, pageId, {
      blocks: [a, { ...b, title: [textRun('나 수정')] }],
    })
    assert.ok(edited.ok)
    assert.deepEqual(edited.writes, { inserted: 0, updated: 1, deleted: 0, reordered: 0 })
  })
})

describe('savePageBody — 자리만 밀린 줄은 쓰지 않는다 (FX-23)', () => {
  const para = (text: string): EditorBlock => blk('paragraph', text)
  type Line = { id: string; order_key: string; parent_id: string; last_edited_by: string; stamp: string }
  const linesOf = async (pageId: string): Promise<Map<string, Line>> =>
    new Map(
      (
        await query<Line>(
          `SELECT id, order_key, parent_id, last_edited_by, last_edited_at::text AS stamp FROM block
            WHERE ancestor_path @> ARRAY[$1]::uuid[] AND parent_type = 'block' AND type <> 'page'`,
          [pageId],
        )
      ).map((r) => [r.id, r]),
    )

  test('★ 맨 위에 한 줄을 넣으면 그 행만 — 아래 줄의 키 · 마지막 편집은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const mate = await joinAs(fx.workspaceId, await createUser('줄을 넣은 동료'), 'member')
    const page = await createPage(fx.owner.ctx, { title: [] })
    const lines = Array.from({ length: 30 }, (_, i) => para(`줄 ${i}`))
    assert.ok((await savePageBody(fx.owner.ctx, page.id, { blocks: lines })).ok)
    const before = await linesOf(page.id)

    const top = para('맨 위')
    const saved = await savePageBody(mate.ctx, page.id, { blocks: [top, ...lines] })
    assert.ok(saved.ok)
    assert.deepEqual(saved.writes, { inserted: 1, updated: 0, deleted: 0, reordered: 0 })
    const after = await linesOf(page.id)
    for (const line of lines) assert.deepEqual(after.get(line.id), before.get(line.id))
    assert.equal(after.get(top.id)?.last_edited_by, mate.ctx.userId)
    assert.deepEqual((await loadPageBody(fx.owner.ctx, page.id))?.doc.blocks.map((b) => b.id), [top.id, ...lines.map((b) => b.id)])
  })

  test('★ 한 줄을 옮기면 그 행의 키만 · 들여쓰면 그 줄만 "고친 것"이고 딸려 간 자식은 아니다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const mate = await joinAs(fx.workspaceId, await createUser('줄을 옮긴 동료'), 'member')
    const page = await createPage(fx.owner.ctx, { title: [] })
    const child = para('자식')
    const [a, b, c, d] = [para('가'), para('나'), { ...para('다'), children: [child] }, para('라')]
    assert.ok((await savePageBody(fx.owner.ctx, page.id, { blocks: [a, b, c, d] })).ok)
    const first = await linesOf(page.id)

    const moved = await savePageBody(mate.ctx, page.id, { blocks: [d, a, b, c] })
    assert.ok(moved.ok)
    assert.deepEqual(moved.writes, { inserted: 0, updated: 1, deleted: 0, reordered: 1 })
    const second = await linesOf(page.id)
    for (const line of [a, b, c, child]) assert.deepEqual(second.get(line.id), first.get(line.id))
    assert.ok(second.get(d.id)!.order_key < second.get(a.id)!.order_key)
    assert.equal(second.get(d.id)?.last_edited_by, fx.owner.ctx.userId, '자리만 옮긴 것은 고친 것이 아니다')

    const nested = await savePageBody(mate.ctx, page.id, { blocks: [d, a, { ...b, children: [c] }] })
    assert.ok(nested.ok)
    const third = await linesOf(page.id)
    assert.deepEqual([third.get(c.id)?.parent_id, third.get(c.id)?.last_edited_by], [b.id, mate.ctx.userId])
    assert.deepEqual([third.get(child.id)?.parent_id, third.get(child.id)?.last_edited_by], [c.id, fx.owner.ctx.userId])
    const path = await query<{ ancestor_path: string[] }>(`SELECT ancestor_path FROM block WHERE id = $1`, [child.id])
    assert.deepEqual(path[0].ancestor_path, [page.id, b.id, c.id])
  })
})

describe('savePageBody — 순서 변경', () => {
  test('두 블록을 맞바꿔도 UNIQUE 에 걸리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // ux_block_sibling_order 는 CREATE UNIQUE INDEX 라 지연될 수 없다.
    // 한 문장 안에서 키를 맞바꾸면 중간 상태에서 충돌한다.
    const pageId = await newPage()
    const a = blk('paragraph', '가')
    const b = blk('paragraph', '나')

    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [a, b] })).ok)
    const swapped = await savePageBody(fx.owner.ctx, pageId, { blocks: [b, a] })
    assert.ok(swapped.ok, JSON.stringify(swapped))

    const loaded = await loadPageBody(fx.owner.ctx, pageId)
    assert.deepEqual(loaded?.doc.blocks.map((x) => x.title[0]?.plain_text), ['나', '가'])
  })

  test('여러 블록을 뒤집어도 순서가 정확하다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const blocks = Array.from({ length: 12 }, (_, i) => blk('paragraph', `b${i}`))

    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks })).ok)
    const reversed = [...blocks].reverse()
    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: reversed })).ok)

    const loaded = await loadPageBody(fx.owner.ctx, pageId)
    assert.deepEqual(
      loaded?.doc.blocks.map((x) => x.title[0]?.plain_text),
      reversed.map((x) => x.title[0]?.plain_text),
    )
  })

  test('블록을 다른 부모로 옮기면 중첩이 따라간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const child = blk('paragraph', '움직이는 블록')
    const parent = blk('toggle', '토글')

    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [parent, child] })).ok)
    // child 를 parent 안으로 들여쓴다 (Tab).
    assert.ok(
      (await savePageBody(fx.owner.ctx, pageId, { blocks: [{ ...parent, children: [child] }] })).ok,
    )

    const loaded = await loadPageBody(fx.owner.ctx, pageId)
    assert.equal(loaded?.doc.blocks.length, 1)
    assert.equal(loaded?.doc.blocks[0].children?.[0].id, child.id)
  })

  test('★ 부모만 바뀌고 키 문자열은 같은 이동도 UNIQUE 에 걸리지 않는다', async (t) => {
    // 실제 브라우저 검증에서 잡은 것(F-01-08 드래그). 키는 위치로 결정론적으로
    // 매겨지므로(a0, a1, …) 루트 첫 블록 B(a0)를 D 의 첫 자식(역시 a0)으로
    // 옮기면 **키 문자열이 그대로**다. 임시 키 단계가 "키가 바뀌는 행"만 비켜
    // 두면 B 는 (페이지, a0) 에 남은 채로, C 를 (페이지, a0) 으로 옮기는 UPDATE 가
    // 먼저 돌아 충돌한다. 기존 조작(Tab/Shift+Tab)은 우연히 늘 키도 바뀌어서
    // 이 구멍을 밟지 않았다.
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const [b, c, a, d] = [
      blk('paragraph', 'B'),
      blk('paragraph', 'C'),
      blk('paragraph', 'A'),
      blk('paragraph', 'D'),
    ]

    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [b, c, a, d] })).ok)
    const moved = await savePageBody(fx.owner.ctx, pageId, {
      blocks: [c, a, { ...d, children: [b] }],
    })
    assert.ok(moved.ok, `저장이 거부됐다: ${JSON.stringify(moved)}`)

    const loaded = await loadPageBody(fx.owner.ctx, pageId)
    assert.ok(loaded)
    assert.deepEqual(shape(loaded.doc), [
      ['paragraph', 'C', []],
      ['paragraph', 'A', []],
      ['paragraph', 'D', [['paragraph', 'B', []]]],
    ])
  })
})

describe('savePageBody — 삭제 (X-3 / B5)', () => {
  test('문서에서 사라진 본문 블록은 행이 지워진다 — 휴지통에 가지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { query } = await import('../db/pool.ts')
    const pageId = await newPage()
    const keep = blk('paragraph', '남는다')
    const gone = blk('paragraph', '사라진다')

    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [keep, gone] })).ok)
    const removed = await savePageBody(fx.owner.ctx, pageId, { blocks: [keep] })
    assert.ok(removed.ok)
    assert.equal(removed.writes.deleted, 1)

    // X-3: lifecycle 은 type='page' 만의 축이다. 문단은 trashed 가 될 수 없으므로
    // 물리 삭제가 유일한 표현이다. 행 자체가 없어야 한다.
    const rows = await query(`SELECT id FROM block WHERE id = $1`, [gone.id])
    assert.equal(rows.length, 0)
  })

  test('부모를 지우면 자식도 함께 사라진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { query } = await import('../db/pool.ts')
    const pageId = await newPage()
    const child = blk('paragraph', '자식')
    const parent = blk('toggle', '부모', [child])

    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [parent] })).ok)
    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [] })).ok)

    const rows = await query(`SELECT id FROM block WHERE id = ANY($1::uuid[])`, [
      [parent.id, child.id],
    ])
    assert.equal(rows.length, 0, '자식이 고아로 남았다')
  })
})

describe('savePageBody — 자식 페이지', () => {
  test('문서에서 자식 페이지가 빠지면 저장을 거부한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // 낡은 탭 하나가 하위 페이지를 통째로 지우는 경로를 막는다.
    const pageId = await newPage()
    const child = await createPage(fx.owner.ctx, {
      parentPageId: pageId,
      title: titleFromPlainText('하위'),
    })

    const result = await savePageBody(fx.owner.ctx, pageId, { blocks: [blk('paragraph', '본문')] })
    assert.equal(result.ok, false)
    if (!result.ok && result.reason === 'page_ref_missing') {
      assert.deepEqual(result.missing, [child.id])
    } else {
      assert.fail(`page_ref_missing 이어야 한다: ${JSON.stringify(result)}`)
    }
  })

  test('자식 페이지를 문서에 두면 저장되고 순서가 바뀐다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const child = await createPage(fx.owner.ctx, {
      parentPageId: pageId,
      title: titleFromPlainText('하위'),
    })

    const para = blk('paragraph', '본문')
    const ref: EditorBlock = { id: child.id, type: 'page', title: [] }

    // 본문을 자식 페이지 **앞**에 둔다.
    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [para, ref] })).ok)

    const loaded = await loadPageBody(fx.owner.ctx, pageId)
    assert.deepEqual(loaded?.doc.blocks.map((b) => b.id), [para.id, child.id])
    // 자식 페이지의 제목은 프로젝터가 건드리지 않는다 — 그 페이지의 것이다. 참조 노드는 제목을 싣지 않고, 볼 수 있으면
    // 따로 준다(HANDOFF §3.2-22).
    assert.deepEqual(loaded?.doc.blocks[1].title, [])
    assert.equal(loaded?.pageRefTitles[child.id], '하위')
  })

  test('자식 페이지를 본문 블록 안으로 중첩하면 서브트리 경로가 다시 쓰인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { queryOne } = await import('../db/pool.ts')

    const pageId = await newPage()
    const child = await createPage(fx.owner.ctx, { parentPageId: pageId })
    // 자식 페이지에 본문과 손자를 달아 서브트리를 만든다.
    //
    // ⚠ 순서가 중요하다. 손자를 먼저 만들면 그 페이지 참조가 자식의 문서에
    // 들어가 있어야 해서, 본문만 넣은 저장이 `page_ref_missing` 으로 거부된다.
    const childBodyId = randomUUID()
    assert.ok(
      (await savePageBody(fx.owner.ctx, child.id, {
        blocks: [{ id: childBodyId, type: 'paragraph', title: [textRun('자식 본문')] }],
      })).ok,
    )
    const grandchild = await createPage(fx.owner.ctx, { parentPageId: child.id })

    const toggle = blk('toggle', '토글')
    const ref: EditorBlock = { id: child.id, type: 'page', title: [] }
    const result = await savePageBody(fx.owner.ctx, pageId, {
      blocks: [{ ...toggle, children: [ref] }],
    })
    assert.ok(result.ok, JSON.stringify(result))

    const pathOf = async (id: string) =>
      (await queryOne<{ ancestor_path: string[]; parent_id: string }>(
        `SELECT ancestor_path, parent_id FROM block WHERE id = $1`,
        [id],
      ))

    // 자식 페이지는 이제 토글의 자식이다.
    const childRow = await pathOf(child.id)
    assert.equal(childRow.parent_id, toggle.id)
    assert.deepEqual(childRow.ancestor_path, [pageId, toggle.id])

    // ★ 서브트리가 따라와야 한다. order_key 만 고쳤다면 여기가 옛 경로로 남는다.
    assert.deepEqual((await pathOf(grandchild.id)).ancestor_path, [pageId, toggle.id, child.id])
    assert.deepEqual((await pathOf(childBodyId)).ancestor_path, [pageId, toggle.id, child.id])

    // 자식 페이지의 본문은 멀쩡해야 한다 — 다른 문서다.
    const childBody = await loadPageBody(fx.owner.ctx, child.id)
    assert.equal(childBody?.doc.blocks[0].title[0]?.plain_text, '자식 본문')

    // 부모 문서에서도 토글 안에 보인다.
    const parentBody = await loadPageBody(fx.owner.ctx, pageId)
    assert.deepEqual(parentBody?.doc.blocks[0].children?.map((b) => b.id), [child.id])
  })

  test('중첩했다가 다시 페이지 직속으로 꺼낼 수 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { queryOne } = await import('../db/pool.ts')

    const pageId = await newPage()
    const child = await createPage(fx.owner.ctx, { parentPageId: pageId })
    const toggle = blk('toggle', '토글')
    const ref: EditorBlock = { id: child.id, type: 'page', title: [] }

    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [{ ...toggle, children: [ref] }] })).ok)
    // 다시 최상위 본문으로.
    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [toggle, ref] })).ok)

    const row = await queryOne<{ parent_id: string; ancestor_path: string[] }>(
      `SELECT parent_id, ancestor_path FROM block WHERE id = $1`,
      [child.id],
    )
    assert.equal(row.parent_id, pageId)
    assert.deepEqual(row.ancestor_path, [pageId])
  })

  test('★ 상속을 끊은 하위 페이지를 토글 안으로 옮겨도 자기 스코프를 지킨다 — 볼 수 없는 멤버의 사이드바에 나가지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { queryOne } = await import('../db/pool.ts')
    const member = await joinAs(fx.workspaceId, await createUser('멤버'), 'member')

    const pageId = await newPage()
    const secret = await createPage(fx.owner.ctx, { parentPageId: pageId, title: titleFromPlainText('비밀') })
    assert.equal((await stopInheriting(fx.owner.ctx, secret.id)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, secret.id, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, secret.id, { type: 'workspace_everyone' })).ok, true)

    const toggle = blk('toggle', '토글')
    const ref: EditorBlock = { id: secret.id, type: 'page', title: [] }
    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [{ ...toggle, children: [ref] }] })).ok)

    const row = await queryOne<{ parent_id: string; perm_scope_id: string }>(
      `SELECT parent_id, perm_scope_id FROM block WHERE id = $1`,
      [secret.id],
    )
    assert.equal(row.parent_id, toggle.id, '전제: 토글 안으로 옮겼다')
    assert.equal(row.perm_scope_id, secret.id, '비공개 하위 페이지의 스코프가 부모 페이지의 것으로 덮였다')
    assert.equal(await canViewPage(member.ctx, secret.id), false)
    assert.ok(!JSON.stringify(await listPageTree(member.ctx)).includes(secret.id), '멤버의 사이드바에 볼 수 없는 페이지가 나왔다')
  })

  test('중첩한 자식 페이지가 순서에서 제자리에 온다', async (t) => {
    if (skipReason) return t.skip(skipReason)

    const pageId = await newPage()
    const child = await createPage(fx.owner.ctx, { parentPageId: pageId })
    const toggle = blk('toggle', '토글')
    const first = blk('paragraph', '첫째')
    const ref: EditorBlock = { id: child.id, type: 'page', title: [] }

    // 토글 안에서 본문 뒤에 놓는다.
    assert.ok(
      (await savePageBody(fx.owner.ctx, pageId, {
        blocks: [{ ...toggle, children: [first, ref] }],
      })).ok,
    )

    const body = await loadPageBody(fx.owner.ctx, pageId)
    assert.deepEqual(body?.doc.blocks[0].children?.map((b) => b.id), [first.id, child.id])
  })

  test('참조를 담은 블록을 다른 블록 밑으로 옮기면 하위 페이지와 그 서브트리의 경로가 따라간다 — 참조의 부모가 그대로여도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { queryOne } = await import('../db/pool.ts')
    const pathOf = async (id: string) =>
      (await queryOne<{ ancestor_path: string[] }>(`SELECT ancestor_path FROM block WHERE id = $1`, [id])).ancestor_path

    const pageId = await newPage()
    const child = await createPage(fx.owner.ctx, { parentPageId: pageId })
    const grandchild = await createPage(fx.owner.ctx, { parentPageId: child.id })
    const holder = blk('toggle', '참조를 담은 토글')
    const outer = blk('toggle', '바깥 토글')
    const ref: EditorBlock = { id: child.id, type: 'page', title: [] }

    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [{ ...holder, children: [ref] }, outer] })).ok)
    assert.deepEqual(await pathOf(child.id), [pageId, holder.id], '전제: 토글 안으로 옮겼다')

    // 토글째 바깥 토글 밑으로 — 참조의 부모(토글)는 그대로다.
    assert.ok(
      (await savePageBody(fx.owner.ctx, pageId, { blocks: [{ ...outer, children: [{ ...holder, children: [ref] }] }] })).ok,
    )
    assert.deepEqual(await pathOf(holder.id), [pageId, outer.id], '전제: 토글 행은 따라갔다')
    assert.deepEqual(await pathOf(child.id), [pageId, outer.id, holder.id], '하위 페이지의 경로가 옛 자리에 남았다')
    assert.deepEqual(
      await pathOf(grandchild.id),
      [pageId, outer.id, holder.id, child.id],
      '하위 페이지 자손의 경로가 옛 자리에 남았다',
    )
  })

  test('중첩이 깊이 상한을 넘기면 거부하고 아무것도 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { query, queryOne } = await import('../db/pool.ts')
    // 거부 직전까지 투영이 쓴 것(지우기 · 넣기 · 임시 키)까지 보려고 그 페이지 아래 행 전체를 비교한다.
    // 자식의 경로만 보면 `relocateSubtree` 가 경로를 쓰기 전에 던지므로 늘 같다.
    const rowsUnder = async (id: string) =>
      query<{ id: string; parent_id: string; order_key: string; ancestor_path: string[] }>(
        `SELECT id, parent_id, order_key, ancestor_path FROM block
          WHERE ancestor_path @> ARRAY[$1::uuid] ORDER BY id`,
        [id],
      )

    const pageId = await newPage()
    const child = await createPage(fx.owner.ctx, { parentPageId: pageId })
    const ref: EditorBlock = { id: child.id, type: 'page', title: [] }

    // 토글을 깊게 쌓는다. 페이지 본문 블록도 ancestor_path 에 들어가므로
    // 페이지를 99단 만들지 않고도 상한에 닿을 수 있다 — 훨씬 싸다.
    const deepest = blk('toggle', '가장 깊은 토글')
    let nested: EditorBlock = deepest
    for (let i = 1; i < 99; i += 1) nested = blk('toggle', `t${i}`, [nested])

    // 1) 깊은 토글 + 자식 페이지는 최상위에
    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [nested, ref] })).ok)
    const before = await queryOne<{ ancestor_path: string[] }>(
      `SELECT ancestor_path FROM block WHERE id = $1`,
      [child.id],
    )
    const rowsBefore = await rowsUnder(pageId)

    // 2) 자식 페이지를 가장 깊은 토글 안으로 → 상한 초과
    const withChildInside = (node: EditorBlock): EditorBlock =>
      node.id === deepest.id
        ? { ...node, children: [ref] }
        : { ...node, children: (node.children ?? []).map(withChildInside) }

    const result = await savePageBody(fx.owner.ctx, pageId, {
      blocks: [withChildInside(nested)],
    })

    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.reason, 'page_ref_too_deep')

    // 트랜잭션이 통째로 롤백돼야 한다 — 자식 페이지가 어중간한 자리에 남으면
    // 트리가 깨진 채로 굴러간다.
    const after = await queryOne<{ ancestor_path: string[] }>(
      `SELECT ancestor_path FROM block WHERE id = $1`,
      [child.id],
    )
    assert.deepEqual(after.ancestor_path, before.ancestor_path, '거부됐는데 자리가 바뀌었다')
    assert.deepEqual(await rowsUnder(pageId), rowsBefore, '거부됐는데 투영이 쓰다 만 것(임시 키 · 지우기 · 넣기)이 커밋됐다')
  })

  test('휴지통에 있는 자식 페이지의 order_key 를 밀어내지 않는다 (B2)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { query } = await import('../db/pool.ts')
    const pageId = await newPage()
    const trashed = await createPage(fx.owner.ctx, { parentPageId: pageId })

    // B2: 삭제 시 parent_id · order_key 를 절대 변경하지 않는다.
    await query(
      `UPDATE block SET lifecycle='trashed', trashed_at=now(), trashed_by=$2, trash_root_id=id,
                        purge_after = now() + interval '30 days'
        WHERE id = $1`,
      [trashed.id, fx.owner.userId],
    )

    // 이제 본문을 저장한다. 문서에는 휴지통 페이지가 없다.
    const saved = await savePageBody(fx.owner.ctx, pageId, {
      blocks: [blk('paragraph', '가'), blk('paragraph', '나')],
    })
    assert.ok(saved.ok, JSON.stringify(saved))

    const row = await query<{ order_key: string; lifecycle: string }>(
      `SELECT order_key, lifecycle FROM block WHERE id = $1`,
      [trashed.id],
    )
    assert.equal(row[0].order_key, trashed.orderKey, '휴지통 페이지의 키가 바뀌었다 (B2 위반)')
    assert.equal(row[0].lifecycle, 'trashed')
  })
})

describe('savePageBody — 이 본문의 하위 페이지가 아닌 참조 (유령 페이지)', () => {
  const ref = (id: string): EditorBlock => ({ id, type: 'page', title: [] })
  const placeOf = async (id: string) =>
    (
      await query<{ lifecycle: string; parent_id: string; order_key: string; ancestor_path: string[]; version: string }>(
        `SELECT lifecycle, parent_id, order_key, ancestor_path, version FROM block WHERE id = $1`,
        [id],
      )
    )[0]
  const idsOf = (doc: EditorDoc | undefined): unknown =>
    doc?.blocks.map((b) => (b.children?.length ? [b.id, b.children.map((c) => c.id)] : b.id))

  test('★ 없는 페이지를 가리키는 참조는 빼고 저장한다 — 페이지 행을 만들지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const kept = blk('paragraph', '남는 글')
    const ghost = randomUUID()

    const result = await savePageBody(fx.owner.ctx, pageId, { blocks: [kept, ref(ghost)] })
    assert.ok(result.ok, JSON.stringify(result))
    assert.equal(await placeOf(ghost), undefined, '없는 페이지를 가리키는 참조가 페이지 행이 됐다')
    assert.deepEqual(idsOf((await loadPageBody(fx.owner.ctx, pageId))?.doc), [kept.id])
    await assertBodyMatchesYDoc(fx.owner.ctx, pageId)
  })

  test('★ 다른 본문의 페이지를 가리키는 참조는 빼고 저장한다 — 그 페이지를 옮기지도 던지지도 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const other = await newPage('다른 최상위')
    const foreign = await createPage(fx.owner.ctx, { parentPageId: other })
    const kept = blk('paragraph', '남는 글')
    const [otherBefore, foreignBefore] = [await placeOf(other), await placeOf(foreign.id)]

    const result = await savePageBody(fx.owner.ctx, pageId, { blocks: [kept, ref(foreign.id), ref(other)] })
    assert.ok(result.ok, JSON.stringify(result))
    assert.deepEqual([await placeOf(other), await placeOf(foreign.id)], [otherBefore, foreignBefore], '다른 본문의 페이지가 움직였다')
    assert.deepEqual(idsOf((await loadPageBody(fx.owner.ctx, pageId))?.doc), [kept.id])
    await assertBodyMatchesYDoc(fx.owner.ctx, pageId)
    await assertBodyMatchesYDoc(fx.owner.ctx, other)
  })

  test('★ 휴지통에 간 하위 페이지를 담은 낡은 문서는 그 참조를 빼고 저장한다 — 자리를 옮기지 않고(B2) 되살리면 원래 자리다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { trashPage, restorePage } = await import('./trash.ts')
    const pageId = await newPage()
    const child = await createPage(fx.owner.ctx, { parentPageId: pageId })
    const first = blk('paragraph', '가')
    const toggle = blk('toggle', '토글')
    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [first, toggle, ref(child.id)] })).ok)
    const before = await placeOf(child.id)
    await trashPage(fx.owner.ctx, child.id)

    // 휴지통으로 보낸 것을 모르는 탭 — 글자를 고치고 하위 페이지를 토글 안으로 옮겼다.
    const stale = { blocks: [{ ...first, title: [textRun('가!')] }, { ...toggle, children: [ref(child.id)] }] }
    const result = await savePageBody(fx.owner.ctx, pageId, stale)
    assert.ok(result.ok, JSON.stringify(result))
    const after = await placeOf(child.id)
    assert.deepEqual(
      [after.lifecycle, after.parent_id, after.order_key],
      ['trashed', before.parent_id, before.order_key],
      '휴지통 페이지의 자리가 바뀌었다(B2)',
    )
    assert.deepEqual(idsOf((await loadPageBody(fx.owner.ctx, pageId))?.doc), [first.id, toggle.id])
    await assertBodyMatchesYDoc(fx.owner.ctx, pageId)

    await restorePage(fx.owner.ctx, child.id)
    assert.deepEqual(idsOf((await loadPageBody(fx.owner.ctx, pageId))?.doc), [first.id, toggle.id, child.id], '되살린 자리가 원래 자리가 아니다')
    await assertBodyMatchesYDoc(fx.owner.ctx, pageId)
  })
})

describe('savePageBody — 거부 경로', () => {
  test('다른 워크스페이스의 페이지는 not_found 다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const otherWs = await createBareWorkspace('본문 격리')
    const other = await joinAs(otherWs, await createUser(), 'owner')
    const foreign = await createPage(other.ctx, { title: titleFromPlainText('남의 페이지') })

    const result = await savePageBody(fx.owner.ctx, foreign.id, {
      blocks: [blk('paragraph', '침입')],
    })
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.reason, 'not_found')

    // 실제로 아무것도 안 써졌는지 확인한다.
    const loaded = await loadPageBody(other.ctx, foreign.id)
    assert.deepEqual(loaded?.doc.blocks, [])
  })

  test('없는 페이지도 not_found 다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const result = await savePageBody(fx.owner.ctx, asBlockId(randomUUID()), { blocks: [] })
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.reason, 'not_found')
  })

  test('계약을 어긴 문서는 저장 전에 거부한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const dup = randomUUID()
    const result = await savePageBody(fx.owner.ctx, pageId, {
      blocks: [
        { id: dup, type: 'paragraph', title: [] },
        { id: dup, type: 'paragraph', title: [] },
      ],
    })

    assert.equal(result.ok, false)
    if (!result.ok && result.reason === 'invalid_document') {
      assert.ok(result.issues.length > 0)
    } else {
      assert.fail(`invalid_document 여야 한다: ${JSON.stringify(result)}`)
    }
  })
})

describe('savePageBody — 낙관적 잠금 (§5.1 "다른 사람이 편집 중" 배너)', () => {
  test('expectedVersion 이 어긋나면 충돌을 알린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()

    const before = await loadPageBody(fx.owner.ctx, pageId)
    assert.ok(before)

    // 다른 사람이 먼저 저장했다.
    const theirs = await savePageBody(fx.owner.ctx, pageId, { blocks: [blk('paragraph', '남의 글')] })
    assert.ok(theirs.ok)

    const mine = await savePageBody(
      fx.owner.ctx,
      pageId,
      { blocks: [blk('paragraph', '내 글')] },
      { expectedVersion: before.version },
    )
    assert.equal(mine.ok, false)
    if (!mine.ok && mine.reason === 'version_conflict') {
      assert.equal(mine.currentVersion, theirs.version)
    } else {
      assert.fail(`version_conflict 여야 한다: ${JSON.stringify(mine)}`)
    }

    // 거부됐으면 남의 글이 그대로 남아야 한다.
    const loaded = await loadPageBody(fx.owner.ctx, pageId)
    assert.equal(loaded?.doc.blocks[0].title[0]?.plain_text, '남의 글')
  })

  test('expectedVersion 을 주지 않으면 그냥 덮어쓴다 (순수 LWW)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [blk('paragraph', '먼저')] })).ok)
    assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [blk('paragraph', '나중')] })).ok)

    const loaded = await loadPageBody(fx.owner.ctx, pageId)
    assert.equal(loaded?.doc.blocks[0].title[0]?.plain_text, '나중')
  })

  test('저장하면 version 이 오르고 그 값으로 다음 저장이 통과한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()

    const first = await savePageBody(fx.owner.ctx, pageId, { blocks: [blk('paragraph', '1')] })
    assert.ok(first.ok)
    const second = await savePageBody(
      fx.owner.ctx,
      pageId,
      { blocks: [blk('paragraph', '2')] },
      { expectedVersion: first.version },
    )
    assert.ok(second.ok, JSON.stringify(second))
    assert.ok(Number(second.version) > Number(first.version))
  })
})

describe('savePageBody — 문서 경계', () => {
  test('자식 페이지의 본문은 부모 저장에 영향받지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // 범위 계산이 ancestor_path 였다면 여기서 자식 페이지의 본문이 지워진다.
    const pageId = await newPage()
    const child = await createPage(fx.owner.ctx, { parentPageId: pageId })

    const childBody = blk('paragraph', '자식 페이지의 본문')
    assert.ok((await savePageBody(fx.owner.ctx, child.id, { blocks: [childBody] })).ok)

    const ref: EditorBlock = { id: child.id, type: 'page', title: [] }
    assert.ok(
      (await savePageBody(fx.owner.ctx, pageId, { blocks: [blk('paragraph', '부모 본문'), ref] })).ok,
    )

    const childLoaded = await loadPageBody(fx.owner.ctx, child.id)
    assert.deepEqual(
      childLoaded?.doc.blocks.map((b) => b.title[0]?.plain_text),
      ['자식 페이지의 본문'],
      '부모를 저장했더니 자식 페이지의 본문이 사라졌다',
    )
  })
})
