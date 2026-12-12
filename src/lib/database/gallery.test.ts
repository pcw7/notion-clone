/**
 * 갤러리 레이아웃 — 읽기 · 검증 · 합치기 (DB 심화 2f-2조각 · F-04-05 · DB 없음)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 읽기는 너그럽다 — 없거나 모르는 값은 그 키만 기본값
 *   ② 바꿀 키만 받는다 — 모르는 키 · 값 · 빈 객체는 거부
 *   ③ 합치기 — 바꾼 키만 바뀐다
 *   ④ 목록이 저장 CHECK(0057 · 0125 가 다시 세웠다)과 같다
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  DEFAULT_BOARD_LAYOUT,
  DEFAULT_GALLERY_LAYOUT,
  GALLERY_ASPECTS,
  GALLERY_COVERS,
  GALLERY_SIZES,
  galleryMergeIssues,
  mergeGalleryLayout,
  readGalleryLayout,
  showsCardCovers,
  validateGalleryPatch,
} from './gallery.ts'

describe('① 읽기', () => {
  test('없으면 기본값 · 모르는 값은 그 키만 기본값', () => {
    assert.deepEqual(readGalleryLayout({}), DEFAULT_GALLERY_LAYOUT)
    assert.deepEqual(readGalleryLayout(null), DEFAULT_GALLERY_LAYOUT)
    assert.deepEqual(readGalleryLayout({ gallery: { cover: 'none', cover_size: 'huge' } }), {
      cover: 'none',
      cover_size: DEFAULT_GALLERY_LAYOUT.cover_size,
      cover_aspect: DEFAULT_GALLERY_LAYOUT.cover_aspect,
    })
  })
})

describe('①b 보드의 기본(BC-1)', () => {
  test('저장된 것이 없으면 보드는 미리보기 없음 · 갤러리와 종류를 안 주면 page_content · 저장된 값은 종류와 상관없이 그대로', () => {
    assert.deepEqual(readGalleryLayout({}, 'board'), DEFAULT_BOARD_LAYOUT)
    assert.equal(DEFAULT_BOARD_LAYOUT.cover, 'none')
    assert.equal(readGalleryLayout({}, 'gallery').cover, 'page_content')
    assert.equal(readGalleryLayout({}).cover, 'page_content')
    assert.equal(readGalleryLayout({ gallery: { cover: 'page_cover' } }, 'board').cover, 'page_cover')
    // 저장된 모양에서 모르는 값 · 빠진 키는 보드의 기본으로
    assert.deepEqual(readGalleryLayout({ gallery: { cover_size: 'large' } }, 'board'), { cover: 'none', cover_size: 'large', cover_aspect: 'cover' })
    assert.equal(showsCardCovers('board') && showsCardCovers('gallery'), true)
    assert.equal(showsCardCovers('table'), false)
  })
})

describe('② 검증', () => {
  test('바꿀 키만 · 모르는 키 · 값 · 빈 객체는 거부', () => {
    assert.deepEqual(validateGalleryPatch({ cover_size: 'large' }), [])
    assert.deepEqual(validateGalleryPatch({ cover: 'none', cover_aspect: 'contain' }), [])
    // 'page_cover' 는 PC-5(0125)부터 받는다 — 모르는 값의 예는 'cover_image'
    assert.equal(validateGalleryPatch({ cover: 'page_cover' }).length, 0)
    assert.equal(validateGalleryPatch({ cover: 'cover_image' })[0]?.path, 'gallery.cover')
    assert.equal(validateGalleryPatch({ color: 'red' })[0]?.path, 'gallery.color')
    assert.equal(validateGalleryPatch({}).length, 1)
    assert.equal(validateGalleryPatch([]).length, 1)
    assert.equal(validateGalleryPatch(null).length, 1)
  })
})

describe('③ 합치기', () => {
  test('바꾼 키만 바뀐다', () => {
    assert.deepEqual(mergeGalleryLayout(DEFAULT_GALLERY_LAYOUT, { cover_size: 'small' }), { ...DEFAULT_GALLERY_LAYOUT, cover_size: 'small' })
  })
})

describe('⑤ 파일 속성 미리보기(GF-1)', () => {
  const id = 'a'.repeat(21)
  const types = new Map([[id, 'files'], ['b'.repeat(21), 'text']])

  test('읽기 — property 는 속성 id 와 함께만 · id 가 없으면(손상) 없음', () => {
    assert.deepEqual(readGalleryLayout({ gallery: { cover: 'property', cover_property_id: id, cover_size: 'small' } }), {
      cover: 'property', cover_size: 'small', cover_aspect: 'cover', cover_property_id: id,
    })
    assert.equal(readGalleryLayout({ gallery: { cover: 'property' } }).cover, 'none')
    // property 가 아니면 속성 id 는 읽지 않는다
    assert.equal('cover_property_id' in readGalleryLayout({ gallery: { cover: 'page_cover', cover_property_id: id } }), false)
  })

  test('검증 — 이 표의 files 속성만 · 글이 아니면 거부', () => {
    assert.deepEqual(validateGalleryPatch({ cover: 'property', cover_property_id: id }, types), [])
    assert.equal(validateGalleryPatch({ cover: 'property', cover_property_id: 'b'.repeat(21) }, types)[0]?.path, 'gallery.cover_property_id')
    assert.equal(validateGalleryPatch({ cover: 'property', cover_property_id: 'c'.repeat(21) }, types).length, 1)
    assert.equal(validateGalleryPatch({ cover: 'property', cover_property_id: 7 }, types).length, 1)
    assert.equal(validateGalleryPatch({ cover: 'property', cover_property_id: '' }, types).length, 1)
  })

  test('합치기 — property 가 아니면 속성 id 는 버린다 · 일관성(galleryMergeIssues)', () => {
    const withProp = { cover: 'property', cover_size: 'medium', cover_aspect: 'cover', cover_property_id: id } as const
    assert.deepEqual(mergeGalleryLayout(withProp, { cover_size: 'large' }), { ...withProp, cover_size: 'large' })
    assert.deepEqual(mergeGalleryLayout(withProp, { cover: 'page_cover' }), { cover: 'page_cover', cover_size: 'medium', cover_aspect: 'cover' })
    assert.deepEqual(galleryMergeIssues(withProp, { cover_size: 'large' }), [])
    const noId = mergeGalleryLayout(DEFAULT_GALLERY_LAYOUT, { cover: 'property' })
    assert.equal(galleryMergeIssues(noId, { cover: 'property' }).length, 1, "'property' 인데 속성이 없다")
    const stray = mergeGalleryLayout(DEFAULT_GALLERY_LAYOUT, { cover_property_id: id })
    assert.equal(galleryMergeIssues(stray, { cover_property_id: id }).length, 1, 'property 가 아닌데 속성만')
  })
})

describe('④ 저장 CHECK 과 같은 목록', () => {
  test('CHECK 을 마지막으로 세운 0196 의 값들과 같다', () => {
    const sql = readFileSync(new URL('../../../db/migrations/0196_gallery_property_cover.sql', import.meta.url), 'utf8')
    const listOf = (key: string) => {
      const m = sql.match(new RegExp(`'${key}'\\) IN \\(([^)]*)\\)`))
      assert.ok(m, key)
      return [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort()
    }
    assert.deepEqual(listOf('cover'), [...GALLERY_COVERS].sort())
    assert.deepEqual(listOf('cover_size'), [...GALLERY_SIZES].sort())
    assert.deepEqual(listOf('cover_aspect'), [...GALLERY_ASPECTS].sort())
  })
})
