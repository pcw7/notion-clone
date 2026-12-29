/**
 * 갤러리 레이아웃 · 카드 미리보기 (DB 심화 2f-2조각 · F-04-05, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강] 갤러리 ④
 *
 * 이 파일이 지키는 것.
 *
 *   ① 레이아웃 — 기본값(본문의 첫 이미지 · 보통 · 채우기) · ★ 키 단위로 합친다(한 키를 바꿔도 다른 키는 그대로) · 다른 설정
 *      (`configuration` 의 다른 키)을 덮지 않는다 · 틀린 키 · 값은 거부(`invalid_layout`)
 *   ② ★ 카드 미리보기 — 본문 최상위의 첫 이미지(우리 파일은 내용 경로 · 외부는 그 URL) · 이미지가 없는 행은 빠진다 · 첫 이미지가
 *      비어 있으면 미리보기 없음 · 토글 안의 이미지는 보지 않는다 · 휴지통의 행 · 읽을 수 없는 스코프는 빠진다
 *
 * ⚠ skip 은 테스트마다 `ctx.skip` 으로 건다(`describe` 의 skip 옵션은 등록 시점에 평가된다 — HANDOFF §5).
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, type Fixture } from '../testing/db-fixtures.ts'
import { withTransaction } from '../db/tx.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import type { EditorBlock } from '../editor/document.ts'
import { uploadFile } from '../file/file.ts'
import { createDatabase } from './database.ts'
import { createRow, trashRow, updateCells } from './row.ts'
import { createView, updateView } from './view.ts'
import { getView } from './view-read.ts'
import { addProperty, deleteProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import type { CellValue } from './property-types.ts'
import { DEFAULT_GALLERY_LAYOUT, type GalleryLayout } from './gallery.ts'
import { readCardCovers, readGalleryCovers } from './gallery-covers.ts'
import { coverBackground } from '../block/page-cover.ts'
import { createPage } from '../block/page.ts'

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

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? r.reason : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

describe('① 레이아웃', () => {
  test('★ 기본값 · 키 단위로 합친다 · 다른 설정을 덮지 않는다 · 틀린 것은 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: `갤러리 레이아웃 ${Date.now()}` }))
    const view = unwrap(await createView(fx.owner.ctx, db.id, { type: 'gallery' }))
    assert.deepEqual(view.gallery, DEFAULT_GALLERY_LAYOUT)

    // 다른 키가 configuration 에 이미 있다고 하자(다른 뷰 종류의 설정 · 다른 사람이 바꾼 것)
    await withTransaction((tx) => tx.query(`UPDATE view SET configuration = configuration || '{"other": 1}'::jsonb WHERE id = $1`, [view.id]))

    unwrap(await updateView(fx.owner.ctx, view.id, { gallery: { cover_size: 'large' } }))
    unwrap(await updateView(fx.owner.ctx, view.id, { gallery: { cover: 'none' } }))
    const expected: GalleryLayout = { cover: 'none', cover_size: 'large', cover_aspect: 'cover' }
    assert.deepEqual(unwrap(await getView(fx.owner.ctx, view.id)).gallery, expected, '앞에서 바꾼 크기가 남는다')
    const stored = await withTransaction((tx) => tx.queryOne<{ configuration: Record<string, unknown> }>(`SELECT configuration FROM view WHERE id = $1`, [view.id]))
    assert.equal(stored.configuration.other, 1, 'configuration 의 다른 키를 덮지 않는다')

    // 'page_cover' 는 PC-5 부터 받는다(0125) — 모르는 미리보기의 예는 'cover_image'
    for (const bad of [{ cover: 'cover_image' }, { cover_size: 'huge' }, { color: 'red' }, {}]) {
      const r = await updateView(fx.owner.ctx, view.id, { gallery: bad as Partial<GalleryLayout> })
      assert.equal(!r.ok && r.reason, 'invalid_layout', JSON.stringify(bad))
    }
  })
})

describe('④ 보드의 카드 미리보기(BC-1)', () => {
  test('★ 보드 기본은 없음 · 저장하면 보드에서도 그 값 · 종류를 바꿔도 남는다 · 표지는 볼 수 있는 행의 것만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: `보드 카드 ${Date.now()}` }))
    unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: '상태', type: 'select' }))
    const board = unwrap(await createView(fx.owner.ctx, db.id, { type: 'board' }))
    assert.deepEqual(board.gallery, { cover: 'none', cover_size: 'medium', cover_aspect: 'cover' }, '보드의 기본 — 지금 보드의 모양이 안 바뀐다')

    // 크기만 바꿔도 미리보기 기본(없음)은 그대로 저장된다
    unwrap(await updateView(fx.owner.ctx, board.id, { gallery: { cover_size: 'large' } }))
    assert.deepEqual(unwrap(await getView(fx.owner.ctx, board.id)).gallery, { cover: 'none', cover_size: 'large', cover_aspect: 'cover' })
    unwrap(await updateView(fx.owner.ctx, board.id, { gallery: { cover: 'page_cover', cover_aspect: 'contain' } }))
    const saved: GalleryLayout = { cover: 'page_cover', cover_size: 'large', cover_aspect: 'contain' }
    assert.deepEqual(unwrap(await getView(fx.owner.ctx, board.id)).gallery, saved)

    // 갤러리 ↔ 보드로 바꿔도 설정이 남는다
    unwrap(await updateView(fx.owner.ctx, board.id, { type: 'gallery' }))
    assert.deepEqual(unwrap(await getView(fx.owner.ctx, board.id)).gallery, saved)
    unwrap(await updateView(fx.owner.ctx, board.id, { type: 'board' }))
    assert.deepEqual(unwrap(await getView(fx.owner.ctx, board.id)).gallery, saved)

    // 표지 읽기 — cover 면 싣고 none 이면 싣지 않는다 · 휴지통의 행 · 다른 워크스페이스의 세션은 빠진다
    const row = async () => unwrap(await createRow(fx.owner.ctx, db.dataSourceId, {})).id
    const [shown, trashed] = [await row(), await row()]
    await withTransaction(async (tx) => {
      for (const id of [shown, trashed]) {
        await tx.query(`UPDATE block SET format = format || jsonb_build_object('page_cover', $2::jsonb) WHERE id = $1`, [
          id,
          JSON.stringify({ type: 'external', url: 'https://example.com/board.png' }),
        ])
      }
    })
    unwrap(await trashRow(fx.owner.ctx, trashed))
    const layout = unwrap(await getView(fx.owner.ctx, board.id)).gallery
    assert.deepEqual(await readGalleryCovers(fx.owner.ctx, layout, [shown, trashed]), { [shown]: 'https://example.com/board.png' })
    assert.deepEqual(await readGalleryCovers(fx.owner.ctx, { cover: 'none' }, [shown]), {}, '없음이면 싣지 않는다')
    const other = await makeFixture()
    assert.deepEqual(await readGalleryCovers(other.owner.ctx, layout, [shown]), {}, '볼 수 없는 세션')
  })
})

describe('② 카드 미리보기 — 본문의 첫 이미지', () => {
  test('★ 본문의 첫 이미지(깊이 우선 — 토글 · 컬럼 안도 · Y-1) · 없으면 빠진다 · 첫 이미지가 비면 없음 · 하위 페이지 안은 아니다 · 휴지통의 행은 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: `미리보기 ${Date.now()}` }))
    const row = async () => unwrap(await createRow(fx.owner.ctx, db.dataSourceId, {})).id
    const [withFile, withUrl, plain, emptyFirst, inToggle, trashed, inColumn, afterToggle, inSubPage] = [
      await row(), await row(), await row(), await row(), await row(), await row(), await row(), await row(), await row(),
    ]

    const uploaded = await uploadFile(fx.owner.ctx, { bytes: randomBytes(64), mime: 'image/png', originalName: 'a.png' })
    assert.ok(uploaded.ok)
    const image = (source: unknown): EditorBlock => ({ id: randomUUID(), type: 'image', title: [], properties: source === null ? {} : { source } })
    const para = (): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [] })
    const save = async (pageId: string, blocks: EditorBlock[]) => {
      const body = await loadPageBody(fx.owner.ctx, pageId as never)
      assert.ok(body !== null)
      const saved = await savePageBody(fx.owner.ctx, pageId as never, { blocks }, { expectedVersion: body.version })
      assert.equal(saved.ok, true, JSON.stringify(saved))
    }
    await save(withFile, [para(), image({ type: 'file', file_id: uploaded.file.id }), image({ type: 'external', url: 'https://example.com/second.png' })])
    await save(withUrl, [image({ type: 'external', url: 'https://example.com/a.png' })])
    await save(plain, [para()])
    await save(emptyFirst, [image(null), image({ type: 'external', url: 'https://example.com/later.png' })])
    await save(inToggle, [{ id: randomUUID(), type: 'toggle', title: [], children: [image({ type: 'external', url: 'https://example.com/inner.png' })] }])
    await save(trashed, [image({ type: 'external', url: 'https://example.com/trashed.png' })])
    // 깊이 우선 차례(Y-1) — 컬럼 안 · 토글 안의 것이 그 뒤의 최상위 이미지보다 먼저 · 하위 페이지 안으로는 내려가지 않는다
    const column = (...kids: EditorBlock[]): EditorBlock => ({ id: randomUUID(), type: 'column', title: [], children: kids })
    await save(inColumn, [
      para(),
      { id: randomUUID(), type: 'column_list', title: [], children: [column(para()), column(image({ type: 'external', url: 'https://example.com/column.png' }))] },
    ])
    await save(afterToggle, [
      { id: randomUUID(), type: 'toggle', title: [], children: [image({ type: 'external', url: 'https://example.com/first.png' })] },
      image({ type: 'external', url: 'https://example.com/top-later.png' }),
    ])
    await save(inSubPage, [para()])
    const sub = await createPage(fx.owner.ctx, { parentPageId: inSubPage as never })
    await save(sub.id, [image({ type: 'external', url: 'https://example.com/sub-page.png' })])
    unwrap(await trashRow(fx.owner.ctx, trashed))

    const covers = await readCardCovers(fx.owner.ctx, [withFile, withUrl, plain, emptyFirst, inToggle, trashed, inColumn, afterToggle, inSubPage])
    assert.deepEqual(covers, {
      [withFile]: `/api/workspaces/${fx.owner.ctx.workspaceId}/files/${uploaded.file.id}/content`,
      [withUrl]: 'https://example.com/a.png',
      // 토글 · 컬럼 안도(Y-1 — 처음엔 최상위만 봤다) · 깊이 우선 차례 · 하위 페이지의 본문은 아니다(inSubPage 는 없다)
      [inToggle]: 'https://example.com/inner.png',
      [inColumn]: 'https://example.com/column.png',
      [afterToggle]: 'https://example.com/first.png',
    })
  })

  test('읽을 수 없는 워크스페이스의 행 id 를 주어도 아무것도 나오지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: `미리보기 남의 것 ${Date.now()}` }))
    const id = unwrap(await createRow(fx.owner.ctx, db.dataSourceId, {})).id
    const body = await loadPageBody(fx.owner.ctx, id as never)
    assert.ok(body !== null)
    const saved = await savePageBody(
      fx.owner.ctx,
      id as never,
      { blocks: [{ id: randomUUID(), type: 'image', title: [], properties: { source: { type: 'external', url: 'https://example.com/x.png' } } }] },
      { expectedVersion: body.version },
    )
    assert.equal(saved.ok, true)
    assert.ok(Object.keys(await readCardCovers(fx.owner.ctx, [id])).length === 1, '주인에게는 보인다')
    const other = await makeFixture()
    assert.deepEqual(await readCardCovers(other.owner.ctx, [id]), {}, '다른 워크스페이스의 세션')
  })
})

describe('③ 카드 미리보기 — 행 페이지의 커버(PC-5)', () => {
  test('★ 레이아웃이 page_cover 를 받는다 · 내장 커버는 배경 · 주소는 그 주소 · 올린 이미지는 파일 경로 · 커버가 없거나 휴지통의 행은 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: `커버 카드 ${Date.now()}` }))
    const view = unwrap(await createView(fx.owner.ctx, db.id, { type: 'gallery' }))
    unwrap(await updateView(fx.owner.ctx, view.id, { gallery: { cover: 'page_cover' } }))
    assert.equal(unwrap(await getView(fx.owner.ctx, view.id)).gallery.cover, 'page_cover')

    const row = async () => unwrap(await createRow(fx.owner.ctx, db.dataSourceId, {})).id
    const [gallery, external, file, none, trashed] = [await row(), await row(), await row(), await row(), await row()]
    const fileId = randomUUID()
    await withTransaction(async (tx) => {
      for (const [id, cover] of [
        [gallery, { type: 'gallery', gallery: 'gradient_3' }],
        [external, { type: 'external', url: 'https://example.com/cover.png' }],
        [file, { type: 'file', file_id: fileId }],
        [trashed, { type: 'gallery', gallery: 'solid_red' }],
      ] as const) {
        await tx.query(`UPDATE block SET format = format || jsonb_build_object('page_cover', $2::jsonb) WHERE id = $1`, [id, JSON.stringify(cover)])
      }
    })
    unwrap(await trashRow(fx.owner.ctx, trashed))

    assert.deepEqual(await readGalleryCovers(fx.owner.ctx, { cover: 'page_cover' }, [gallery, external, file, none, trashed]), {
      [gallery]: { background: coverBackground({ type: 'gallery', gallery: 'gradient_3' }) },
      [external]: 'https://example.com/cover.png',
      [file]: `/api/workspaces/${fx.owner.ctx.workspaceId}/files/${fileId}/content`,
    })
    assert.deepEqual(await readGalleryCovers(fx.owner.ctx, { cover: 'none' }, [gallery]), {}, '미리보기 없음')
    assert.deepEqual(await readGalleryCovers(fx.owner.ctx, { cover: 'page_content' }, [gallery]), {}, '본문의 첫 이미지 — 커버는 본문이 아니다')
  })
})

describe('⑤ 카드 미리보기 — 파일 속성의 첫 이미지(GF-1)', () => {
  const filesCell = (...ids: string[]): CellValue => ({ type: 'files', files: ids.map((id, i) => ({ id, name: `f${i}` })) })

  async function setup(viewType: 'gallery' | 'board' = 'gallery') {
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: `파일 미리보기 ${Date.now()} ${Math.random()}` }))
    const ds = db.dataSourceId
    unwrap(await addProperty(fx.owner.ctx, ds, { name: '첨부', type: 'files' }))
    unwrap(await addProperty(fx.owner.ctx, ds, { name: '메모', type: 'rich_text' }))
    if (viewType === 'board') unwrap(await addProperty(fx.owner.ctx, ds, { name: '상태', type: 'select' })) // 보드는 묶을 속성이 있어야 선다
    const props = unwrap(await getSchema(fx.owner.ctx, ds)).properties
    const files = props.find((p) => p.name === '첨부')!.id
    const memo = props.find((p) => p.name === '메모')!.id
    const view = unwrap(await createView(fx.owner.ctx, db.id, { type: viewType }))
    const row = async () => unwrap(await createRow(fx.owner.ctx, ds, {})).id
    const put = async (rowId: string, propertyId: string, value: CellValue) => unwrap(await updateCells(fx.owner.ctx, rowId, { cells: [{ propertyId, value }] }))
    const png = async (who: Fixture = fx) => {
      const r = await uploadFile(who.owner.ctx, { bytes: randomBytes(64), mime: 'image/png', originalName: 'a.png' })
      assert.ok(r.ok)
      return r.file.id
    }
    const text = async () => {
      const r = await uploadFile(fx.owner.ctx, { bytes: new Uint8Array(16).fill(7), mime: 'text/plain', originalName: 'a.txt', kind: 'file' })
      assert.ok(r.ok)
      return r.file.id
    }
    return { db, ds, files, memo, view, row, put, png, text }
  }
  const path = (fileId: string) => `/api/workspaces/${fx.owner.ctx.workspaceId}/files/${fileId}/content`

  test('★ 첫 이미지가 카드의 미리보기 — 이미지가 아닌 파일은 건너뛴다 · 이미지가 없는 행은 빠진다 · 여러 행을 한 번에 · 휴지통의 행은 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const [a, b, none, textOnly, empty, trashed] = [await s.row(), await s.row(), await s.row(), await s.row(), await s.row(), await s.row()]
    const [img1, img2, img3, doc] = [await s.png(), await s.png(), await s.png(), await s.text()]
    await s.put(a, s.files, filesCell(doc, img1, img2)) // 글 파일을 건너뛰고 첫 이미지 = img1(두 번째 이미지가 아니다)
    await s.put(b, s.files, filesCell(img3))
    await s.put(textOnly, s.files, filesCell(doc))
    await s.put(empty, s.files, filesCell())
    await s.put(trashed, s.files, filesCell(img1))
    unwrap(await trashRow(fx.owner.ctx, trashed))

    unwrap(await updateView(fx.owner.ctx, s.view.id, { gallery: { cover: 'property', cover_property_id: s.files } }))
    const layout = unwrap(await getView(fx.owner.ctx, s.view.id)).gallery
    assert.deepEqual(layout, { cover: 'property', cover_size: 'medium', cover_aspect: 'cover', cover_property_id: s.files })

    const covers = await readGalleryCovers(fx.owner.ctx, layout, [a, b, none, textOnly, empty, trashed])
    assert.deepEqual(covers, { [a]: path(img1), [b]: path(img3) })

    // 다른 워크스페이스의 세션 · 아무 행도 없다
    const other = await makeFixture()
    assert.deepEqual(await readGalleryCovers(other.owner.ctx, layout, [a, b]), {}, '볼 수 없는 세션')
    assert.deepEqual(await readGalleryCovers(fx.owner.ctx, layout, []), {})
  })

  test('★ 쓰기 검증 — 다른 표의 속성 · files 가 아닌 속성 · 지운 속성 · 속성 id 없는 property · property 가 아닌데 id 가 있다는 거부(invalid_layout)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const foreign = await setup()
    const rejected = async (gallery: Partial<GalleryLayout>, label: string) => {
      const r = await updateView(fx.owner.ctx, s.view.id, { gallery })
      assert.equal(!r.ok && r.reason, 'invalid_layout', label)
    }
    await rejected({ cover: 'property', cover_property_id: foreign.files }, '다른 표의 files 속성')
    await rejected({ cover: 'property', cover_property_id: s.memo }, 'files 가 아닌 속성')
    await rejected({ cover: 'property', cover_property_id: 'x'.repeat(21) }, '없는 속성')
    await rejected({ cover: 'property' }, "'property' 인데 속성 id 가 없다")
    await rejected({ cover: 'page_cover', cover_property_id: s.files }, "property 가 아닌데 속성 id 가 있다")
    await rejected({ cover_property_id: s.files }, '지금 미리보기가 property 가 아닌데 속성 id 만')
    assert.equal(unwrap(await getView(fx.owner.ctx, s.view.id)).gallery.cover, 'page_content', '거부는 아무것도 바꾸지 않는다')

    unwrap(await updateView(fx.owner.ctx, s.view.id, { gallery: { cover: 'property', cover_property_id: s.files } }))
    // 크기만 바꿔도 속성은 남는다 · 다른 미리보기로 바꾸면 속성 id 가 사라진다(CHECK — 그때만 있다)
    unwrap(await updateView(fx.owner.ctx, s.view.id, { gallery: { cover_size: 'large' } }))
    assert.deepEqual(unwrap(await getView(fx.owner.ctx, s.view.id)).gallery, { cover: 'property', cover_size: 'large', cover_aspect: 'cover', cover_property_id: s.files })
    unwrap(await updateView(fx.owner.ctx, s.view.id, { gallery: { cover: 'page_cover' } }))
    assert.deepEqual(unwrap(await getView(fx.owner.ctx, s.view.id)).gallery, { cover: 'page_cover', cover_size: 'large', cover_aspect: 'cover' })
    const stored = await withTransaction((tx) => tx.queryOne<{ g: Record<string, unknown> }>(`SELECT configuration -> 'gallery' AS g FROM view WHERE id = $1`, [s.view.id]))
    assert.equal('cover_property_id' in stored.g, false)
  })

  test('★ 속성을 지우면 커버 없음(오류 아님) — 설정은 남고 읽기가 무시한다 · 보드도 같은 길', async (t) => {
    if (skipReason) return t.skip(skipReason)
    for (const type of ['gallery', 'board'] as const) {
      const s = await setup(type)
      const row = await s.row()
      const img = await s.png()
      await s.put(row, s.files, filesCell(img))
      unwrap(await updateView(fx.owner.ctx, s.view.id, { gallery: { cover: 'property', cover_property_id: s.files } }))
      const layout = unwrap(await getView(fx.owner.ctx, s.view.id)).gallery
      assert.deepEqual(await readGalleryCovers(fx.owner.ctx, layout, [row]), { [row]: path(img) }, `${type} — 첫 이미지`)

      unwrap(await deleteProperty(fx.owner.ctx, s.ds, s.files))
      const after = unwrap(await getView(fx.owner.ctx, s.view.id)).gallery
      assert.equal(after.cover, 'property', `${type} — 설정은 남는다`)
      assert.deepEqual(await readGalleryCovers(fx.owner.ctx, after, [row]), {}, `${type} — 지운 속성은 커버 없음`)
    }
  })
})
