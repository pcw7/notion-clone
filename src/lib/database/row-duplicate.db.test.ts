/**
 * 데이터베이스 행 복제 — DR-1 (정본 [보강 DR-1])
 *
 * 이 파일이 지키는 것.
 *
 *   ① 사본은 **같은 데이터 소스의 행**이고 제목 · 셀 값(글 · 숫자 · 선택 · 다중 선택 · 날짜 · 사람 · 체크 · URL)이 같다 — 꼬리표 없이
 *   ② 시스템 · 계산 속성은 새 행의 규칙대로 새로 정해진다 — 고유 ID 는 다음 번호 · 만든 사람은 복제한 사람
 *   ③ relation 이 사본에도 있고 반대쪽에서도 보인다 · 거울 칸이 "하나만"인데 찬 연결(하위 항목의 자식)은 잇지 않는다
 *   ④ 본문 · 하위 페이지가 복제된다(새 id) · 원본은 그대로
 *   ⑤ 자리 — 원본 바로 뒤(`order_key`) · 수동 순서(`row_position`)가 있으면 거기서도
 *   ⑥ 권한 — 볼 수만 있는 사람은 forbidden · 못 보는 사람 · 없는 행 · 휴지통 · 템플릿 · 다른 워크스페이스는 not_found · 잠금은 막지 않고 옮기지도 않는다
 *   ⑦ 행에 따로 준 접근 권한은 사본에 없다
 *   ⑧ `duplicatePage` 에 행 id 가 오면 거부한다(평범한 페이지로 만들지 않는다)
 *   ⑨ 실패하면 아무것도 남지 않는다(상한 초과)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { withReadTransaction, withTransaction } from '../db/tx.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { setDatabaseLock, setPageLock } from '../permissions/lock.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { duplicatePage, DuplicateError, MAX_DUPLICATE_PAGES } from '../block/duplicate.ts'
import { textRun, toPlainText } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import type { MvpPropertyType } from './property-types.ts'
import type { CellValue } from './property-types.ts'
import { asBlockId } from '../ids.ts'
import { createDatabase } from './database.ts'
import { addProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { addRelationProperty, linkRows, readRelation } from './relation.ts'
import { createRow, listRows, readRow, trashRow, type RowSummary } from './row.ts'
import { moveViewRow } from './row-order.ts'
import { createTemplate } from './template.ts'
import { duplicateRow } from './row-duplicate.ts'
import { enableSubItems } from './sub-items.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let other: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  other = await joinAs(fx.workspaceId, await createUser('다른 멤버'), 'member')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

type Table = { databaseId: string; dataSourceId: string; viewId: string; titleId: string }

const newTable = async (): Promise<Table> => {
  const created = await createDatabase(fx.owner.ctx, { name: '표' })
  assert.equal(created.ok, true)
  if (!created.ok) throw new Error('unreachable')
  const schema = await getSchema(fx.owner.ctx, created.value.dataSourceId)
  assert.equal(schema.ok, true)
  if (!schema.ok) throw new Error('unreachable')
  return {
    databaseId: created.value.id,
    dataSourceId: created.value.dataSourceId,
    viewId: created.value.defaultViewId as string,
    titleId: schema.value.properties.find((p) => p.type === 'title')!.id,
  }
}

const addProp = async (dataSourceId: string, name: string, type: MvpPropertyType | 'unique_id' | 'created_by'): Promise<string> => {
  const added = await addProperty(fx.owner.ctx, dataSourceId, { name, type } as Parameters<typeof addProperty>[2])
  assert.equal(added.ok, true, `프로퍼티 ${name} 추가 실패`)
  if (!added.ok) throw new Error('unreachable')
  const found = added.value.properties.find((p) => p.name === name)
  assert.ok(found !== undefined, `프로퍼티 ${name} 이 스키마에 없다`)
  return found.id
}

const addOption = async (propertyId: string, name: string, orderIdx: string): Promise<string> => {
  const id = randomUUID()
  await withTransaction((tx) =>
    tx.query(`INSERT INTO select_option (id, property_id, name, color, order_idx) VALUES ($1, $2, $3, 'blue', $4)`, [id, propertyId, name, orderIdx]),
  )
  return id
}

const titleCell = (propertyId: string, text: string) => ({ propertyId, value: { type: 'title' as const, title: [textRun(text)] } })

const rowOf = async (table: Table, title: string, cells: readonly { propertyId: string; value: CellValue }[] = []): Promise<RowSummary> => {
  const made = await createRow(fx.owner.ctx, table.dataSourceId, { cells: [titleCell(table.titleId, title), ...cells] })
  assert.equal(made.ok, true, `행 만들기 실패: ${made.ok ? '' : made.reason}`)
  if (!made.ok) throw new Error('unreachable')
  return made.value
}

const unwrapDup = (r: Awaited<ReturnType<typeof duplicateRow>>) => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? r.reason : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

const para = (...runs: ReturnType<typeof textRun>[]): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: runs })
const ref = (pageId: string): EditorBlock => ({ id: pageId, type: 'page', title: [] })

const liveRowCount = async (dataSourceId: string): Promise<number> =>
  Number(
    (
      await withReadTransaction((tx) =>
        tx.queryOne<{ n: string }>(
          `SELECT count(*) AS n FROM page p JOIN block b ON b.id = p.id WHERE p.data_source_id = $1 AND b.lifecycle = 'live'`,
          [dataSourceId],
        ),
      )
    ).n,
  )

/** 이 표를 워크스페이스 모두에게서 닫는다 — 소유자만 남는다. */
const closeTable = async (table: Table) => {
  assert.equal((await grantAccess(fx.owner.ctx, table.databaseId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(fx.owner.ctx, table.databaseId, { type: 'workspace_everyone', id: null })).ok, true)
}

describe('행 복제 — 셀 · 제목 · 시스템 속성', () => {
  test('★ 같은 표의 새 행이고 제목(꼬리표 없음) · 셀 값이 같다 — 시스템 속성은 새로 정해진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const note = await addProp(table.dataSourceId, '메모', 'rich_text')
    const amount = await addProp(table.dataSourceId, '수량', 'number')
    const kind = await addProp(table.dataSourceId, '종류', 'select')
    const tags = await addProp(table.dataSourceId, '태그', 'multi_select')
    const due = await addProp(table.dataSourceId, '기한', 'date')
    const who = await addProp(table.dataSourceId, '담당', 'people')
    const done = await addProp(table.dataSourceId, '완료', 'checkbox')
    const link = await addProp(table.dataSourceId, '링크', 'url')
    await addProp(table.dataSourceId, 'ID', 'unique_id')
    await addProp(table.dataSourceId, '만든 사람', 'created_by')
    const optionA = await addOption(kind, '긴급', 'a0')
    const tagA = await addOption(tags, '앞', 'a0')
    const tagB = await addOption(tags, '뒤', 'a1')

    const source = await rowOf(table, '주간 회의', [
      { propertyId: note, value: { type: 'rich_text', rich_text: [textRun('안건 있음')] } },
      { propertyId: amount, value: { type: 'number', number: 7 } },
      { propertyId: kind, value: { type: 'select', select: { id: optionA } } },
      { propertyId: tags, value: { type: 'multi_select', multi_select: [{ id: tagA }, { id: tagB }] } },
      { propertyId: due, value: { type: 'date', date: { start: '2026-03-01', end: '2026-03-10' } } },
      { propertyId: who, value: { type: 'people', people: [{ id: fx.owner.userId }] } },
      { propertyId: done, value: { type: 'checkbox', checkbox: true } },
      { propertyId: link, value: { type: 'url', url: 'https://example.com/a' } },
    ])
    assert.equal(source.uniqueSeq, 1)

    const copy = unwrapDup(await duplicateRow(other.ctx, source.id)).row
    assert.notEqual(copy.id, source.id)
    assert.equal(copy.title, '주간 회의', '꼬리표가 붙었거나 제목이 비었다')
    for (const id of [note, amount, kind, tags, due, who, done, link]) {
      assert.deepEqual(copy.properties[id], source.properties[id], `셀 ${id} 가 다르다`)
    }
    // 시스템 속성 — 고유 ID 는 다음 번호 · 만든 사람은 복제한 사람
    assert.equal(copy.uniqueSeq, 2, '고유 ID 는 다음 번호여야 한다')
    assert.equal(copy.createdBy, other.userId)
    assert.equal(source.createdBy, fx.owner.userId)

    // 같은 데이터 소스의 보통 행이다 — 표에 서고 원본도 그대로다
    const listed = await listRows(fx.owner.ctx, table.dataSourceId)
    assert.equal(listed.ok, true)
    if (listed.ok) assert.deepEqual(listed.value.rows.map((r) => r.id), [source.id, copy.id], '사본은 원본 바로 뒤여야 한다')
    const original = await withReadTransaction((tx) => readRow(tx, source.id))
    assert.deepEqual(original?.properties, source.properties)
  })
})

describe('행 복제 — relation', () => {
  test('★ 양방향 연결이 사본에도 있고 반대쪽에서도 보인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tasks = await newTable()
    const projects = await newTable()
    const made = await addRelationProperty(fx.owner.ctx, tasks.dataSourceId, {
      name: '프로젝트',
      targetDataSourceId: projects.dataSourceId,
      twoWay: { name: '작업들' },
    })
    assert.equal(made.ok, true)
    if (!made.ok) throw new Error('unreachable')
    const forward = made.value.propertyId
    const back = made.value.syncedPropertyId as string

    const project = await rowOf(projects, '가을 개편')
    const task = await rowOf(tasks, '개편 작업')
    assert.equal((await linkRows(fx.owner.ctx, task.id, forward, { add: [project.id] })).ok, true)

    const dup = unwrapDup(await duplicateRow(fx.owner.ctx, task.id))
    assert.equal(dup.skippedLinks, 0)

    const linked = await readRelation(fx.owner.ctx, dup.row.id, forward)
    assert.equal(linked.ok, true)
    if (linked.ok) assert.deepEqual(linked.value.items.map((r) => r.title), ['가을 개편'])
    // 반대쪽 — 원본 · 사본 둘 다 선다
    const mirrored = await readRelation(fx.owner.ctx, project.id, back)
    assert.equal(mirrored.ok, true)
    if (mirrored.ok) assert.deepEqual(mirrored.value.items.map((r) => r.id).sort(), [task.id, dup.row.id].sort())
  })

  test('★ 하위 항목 — 사본은 같은 부모 밑에 서고 원본의 자식은 원본에 남는다(한 자식이 부모를 둘 갖지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const enabled = await enableSubItems(fx.owner.ctx, table.dataSourceId)
    assert.equal(enabled.ok, true)
    if (!enabled.ok) throw new Error('unreachable')
    const parentProp = enabled.value.parentPropertyId
    const childrenProp = enabled.value.childrenPropertyId

    const top = await rowOf(table, '상위')
    const mid = await rowOf(table, '중간')
    const leaf = await rowOf(table, '잎')
    assert.equal((await linkRows(fx.owner.ctx, mid.id, parentProp, { add: [top.id] })).ok, true)
    assert.equal((await linkRows(fx.owner.ctx, leaf.id, parentProp, { add: [mid.id] })).ok, true)

    const dup = unwrapDup(await duplicateRow(fx.owner.ctx, mid.id))
    const parentOfCopy = await readRelation(fx.owner.ctx, dup.row.id, parentProp)
    assert.equal(parentOfCopy.ok && parentOfCopy.value.items.map((r) => r.id)[0], top.id, '사본은 같은 부모 밑이어야 한다')
    const childrenOfCopy = await readRelation(fx.owner.ctx, dup.row.id, childrenProp)
    assert.equal(childrenOfCopy.ok && childrenOfCopy.value.items.length, 0, '자식이 사본으로 옮겨 갔거나 둘째 부모를 갖는다')
    const leafParent = await readRelation(fx.owner.ctx, leaf.id, parentProp)
    assert.equal(leafParent.ok && leafParent.value.items.map((r) => r.id).join(), mid.id, '자식의 부모가 바뀌었다')
  })
})

describe('행 복제 — 본문 · 하위 페이지', () => {
  test('★ 본문과 하위 페이지가 복제된다 — 새 id · 원본은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const source = await rowOf(table, '회의록')
    const child = await createPage(fx.owner.ctx, { title: titleFromPlainText('지난 안건'), parentPageId: asBlockId(source.id) })
    assert.equal(
      (await savePageBody(fx.owner.ctx, asBlockId(source.id), { blocks: [para(textRun('안건 정리')), ref(child.id)] })).ok,
      true,
    )

    const dup = unwrapDup(await duplicateRow(fx.owner.ctx, source.id))
    const body = await loadPageBody(fx.owner.ctx, asBlockId(dup.row.id))
    assert.ok(body !== null)
    assert.equal(toPlainText(body.doc.blocks[0].title), '안건 정리')
    const copiedRef = body.doc.blocks.find((b) => b.type === 'page')
    assert.ok(copiedRef !== undefined, '사본 본문에 하위 페이지 참조가 없다')
    assert.notEqual(copiedRef.id, child.id, '하위 페이지가 원본을 가리킨다')
    const original = await loadPageBody(fx.owner.ctx, asBlockId(source.id))
    assert.equal(original?.doc.blocks.find((b) => b.type === 'page')?.id, child.id)
  })
})

describe('행 복제 — 자리', () => {
  test('★ 원본 바로 뒤 — 기본 순서(order_key)와 수동 순서(row_position) 모두', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const a = await rowOf(table, 'A')
    const b = await rowOf(table, 'B')
    const c = await rowOf(table, 'C')
    // 수동 순서를 만든다 — C 를 A 앞으로(그 뷰의 자리 없는 행들에 자리가 채워진다)
    const moved = await moveViewRow(fx.owner.ctx, table.viewId, { rowId: c.id, beforeRowId: a.id })
    assert.equal(moved.ok, true)

    const dup = unwrapDup(await duplicateRow(fx.owner.ctx, a.id))
    const keys = await withReadTransaction((tx) =>
      tx.query<{ id: string; order_key: string }>(
        `SELECT id, order_key FROM block WHERE parent_id = $1 ORDER BY order_key COLLATE "C"`,
        [table.dataSourceId],
      ),
    )
    assert.deepEqual(keys.map((k) => k.id), [a.id, dup.row.id, b.id, c.id], '기본 순서에서 사본이 원본 바로 뒤가 아니다')

    const positions = await withReadTransaction((tx) =>
      tx.query<{ row_id: string; order_idx: string }>(
        `SELECT row_id, order_idx FROM row_position WHERE view_id = $1 ORDER BY order_idx COLLATE "C"`,
        [table.viewId],
      ),
    )
    const ids = positions.map((p) => p.row_id)
    assert.ok(ids.includes(dup.row.id), '수동 순서에 사본의 자리가 없다')
    assert.equal(ids.indexOf(dup.row.id), ids.indexOf(a.id) + 1, '수동 순서에서 사본이 원본 바로 뒤가 아니다')
  })
})

describe('행 복제 — 권한 · 거부', () => {
  test('★ 볼 수만 있는 사람은 forbidden · 못 보는 사람은 not_found — 아무것도 남지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const source = await rowOf(table, '원본')
    await closeTable(table)

    // 못 본다
    const before = await liveRowCount(table.dataSourceId)
    const unseen = await duplicateRow(other.ctx, source.id)
    assert.equal(unseen.ok === false && unseen.reason, 'not_found')

    // 보기만
    assert.equal((await grantAccess(fx.owner.ctx, table.databaseId, { type: 'user', id: other.userId }, 'view')).ok, true)
    const viewOnly = await duplicateRow(other.ctx, source.id)
    assert.equal(viewOnly.ok === false && viewOnly.reason, 'forbidden')
    assert.equal(await liveRowCount(table.dataSourceId), before, '거부했는데 행이 생겼다')
  })

  test('★ "만들기만"(create — 행은 만들되 남의 행은 못 본다)인 사람은 남의 행을 복제해 내용을 꺼내지 못한다 — not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const source = await rowOf(table, '남의 비밀 행')
    await closeTable(table)

    assert.equal((await grantAccess(fx.owner.ctx, table.databaseId, { type: 'user', id: other.userId }, 'create')).ok, true)
    const before = await liveRowCount(table.dataSourceId)
    const refused = await duplicateRow(other.ctx, source.id)
    assert.equal(refused.ok === false && refused.reason, 'not_found', '볼 수 없는 행을 복제했다')
    assert.equal(await liveRowCount(table.dataSourceId), before, '거부했는데 행이 생겼다')
  })

  test('★ 없는 행 · 휴지통의 행 · 템플릿 · uuid 가 아닌 것 · 다른 워크스페이스는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const live = await rowOf(table, '살아 있는 행')
    const trashed = await rowOf(table, '버린 행')
    assert.equal((await trashRow(fx.owner.ctx, trashed.id)).ok, true)
    const template = await createTemplate(fx.owner.ctx, table.dataSourceId, { title: '템플릿' })
    assert.equal(template.ok, true)
    if (!template.ok) throw new Error('unreachable')

    const before = await liveRowCount(table.dataSourceId)
    for (const [what, id] of [
      ['없는 id', randomUUID()],
      ['휴지통의 행', trashed.id],
      ['템플릿', template.value.id],
      ['uuid 가 아닌 것', 'not-a-uuid'],
    ] as const) {
      const refused = await duplicateRow(fx.owner.ctx, id)
      assert.equal(refused.ok === false && refused.reason, 'not_found', what)
    }
    // 다른 워크스페이스의 소유자는 이 행을 볼 수 없다
    const stranger = await makeFixture()
    const foreign = await duplicateRow(stranger.owner.ctx, live.id)
    assert.equal(foreign.ok === false && foreign.reason, 'not_found', '다른 워크스페이스')
    assert.equal(await liveRowCount(table.dataSourceId), before)
  })

  test('★ 잠긴 데이터베이스 · 잠긴 행도 복제된다 — 잠금은 옮기지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const source = await rowOf(table, '잠길 행')
    assert.equal((await setPageLock(fx.owner.ctx, source.id, true)).ok, true)
    assert.equal((await setDatabaseLock(fx.owner.ctx, table.databaseId, true)).ok, true)

    const dup = unwrapDup(await duplicateRow(fx.owner.ctx, source.id))
    const locks = await withReadTransaction((tx) =>
      tx.query<{ node_id: string }>(`SELECT node_id FROM node_lock WHERE node_id = ANY($1::uuid[])`, [[source.id, dup.row.id]]),
    )
    assert.deepEqual(locks.map((l) => l.node_id), [source.id], '사본에 잠금이 옮겨 갔다')
    assert.equal(dup.row.title, '잠길 행')
  })

  test('★ 행에 따로 준 접근 권한은 사본에 없다 — 사본은 데이터베이스에서 상속한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const source = await rowOf(table, '공유한 행')
    assert.equal((await grantAccess(fx.owner.ctx, source.id, { type: 'user', id: other.userId }, 'view')).ok, true)
    const own = await withReadTransaction((tx) =>
      tx.queryOne<{ n: string }>(`SELECT count(*) AS n FROM acl_entry WHERE node_id = $1`, [source.id]),
    )
    assert.ok(Number(own.n) >= 1, '전제 — 원본에 부여가 있다')

    const dup = unwrapDup(await duplicateRow(fx.owner.ctx, source.id))
    const copied = await withReadTransaction((tx) =>
      tx.queryOne<{ n: string }>(`SELECT count(*) AS n FROM acl_entry WHERE node_id = $1`, [dup.row.id]),
    )
    assert.equal(Number(copied.n), 0, '행에 준 부여가 사본으로 옮겨 갔다')
  })
})

describe('행 복제 — duplicatePage 와 실패', () => {
  test('★ duplicatePage 에 행 id 를 주면 거부한다 — 평범한 페이지가 되지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const source = await rowOf(table, '행')
    const before = await liveRowCount(table.dataSourceId)
    await assert.rejects(
      duplicatePage(fx.owner.ctx, asBlockId(source.id)),
      (e: unknown) => e instanceof DuplicateError && e.code === 'is_row',
    )
    assert.equal(await liveRowCount(table.dataSourceId), before)
    // 보통 페이지는 그대로 복제된다
    const page = await createPage(fx.owner.ctx, { title: titleFromPlainText('페이지') })
    const copy = await duplicatePage(fx.owner.ctx, asBlockId(page.id))
    assert.equal(toPlainText(copy.page.title), '페이지 (1)')
  })

  test('★ 상한을 넘으면 거부하고 아무것도 남지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const source = await rowOf(table, '큰 행')
    for (let i = 0; i < MAX_DUPLICATE_PAGES; i += 1) {
      await createPage(fx.owner.ctx, { title: titleFromPlainText(`하위 ${i}`), parentPageId: asBlockId(source.id) })
    }
    const before = await liveRowCount(table.dataSourceId)
    const pagesBefore = await withReadTransaction((tx) =>
      tx.queryOne<{ n: string }>(`SELECT count(*) AS n FROM block WHERE workspace_id = $1 AND lifecycle = 'live'`, [fx.workspaceId]),
    )
    const refused = await duplicateRow(fx.owner.ctx, source.id)
    assert.equal(refused.ok === false && refused.reason, 'too_large')
    assert.equal(await liveRowCount(table.dataSourceId), before, '거부했는데 행이 남았다')
    const pagesAfter = await withReadTransaction((tx) =>
      tx.queryOne<{ n: string }>(`SELECT count(*) AS n FROM block WHERE workspace_id = $1 AND lifecycle = 'live'`, [fx.workspaceId]),
    )
    assert.equal(pagesAfter.n, pagesBefore.n, '거부했는데 블록이 남았다')
  })
})
