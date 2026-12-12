/**
 * 갤러리 레이아웃 — 카드 미리보기 · 크기 · 맞춤 (DB 심화 2f-2조각 · F-04-05 · DB 를 모르는 모듈)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강] 갤러리 ④ · 04-database-views.md F-04-05
 *
 * 04: *"`view.configuration = { cover: {type, property_id?}, cover_size, cover_aspect, card_layout, properties[] }`"* — 그중 우리에게 있는
 * 소스와 키만. 저장은 `view.configuration.gallery` 한 키다(04 의 동시편집 엣지 *"configuration 전체를 LWW 로 덮으면 상대 변경이
 * 사라지므로 JSON 전체 교체 금지"* — 다른 뷰 종류의 키와 섞이지 않게 한 칸 아래에 둔다). 그 안은 **세 키 모두** 늘 쓴다 — 읽는 쪽이
 * 빠진 키를 짐작하지 않게. 모양은 CHECK(`ck_view_gallery_layout` · 0057)이 막는다.
 *
 *   cover         'page_content' — 본문의 첫 이미지(최상위 블록 중 처음) · 'page_cover' — 행 페이지의 커버(PC-5 · 0125) · 'none' — 미리보기 없음
 *                 'property' — 파일 속성의 첫 이미지(GF-1 · 0196) — 이때만 `cover_property_id`(그 속성의 id · nanoid 21자)가 함께 있다
 *   cover_size    카드 폭 — small · medium · large
 *   cover_aspect  'cover' — 잘라서 채운다 · 'contain' — 전체를 보인다(여백)
 *
 * 노션의 새 갤러리는 미리보기가 "페이지 내용"이다 — 기본값도 그렇다. 페이지 커버(F-02-06)는 34번 트랙 PC-5 가, 파일 속성(F-03 files)은 GF-1 이 더했다.
 * 속성이 지워졌거나 files 가 아니게 되면 읽기가 'none' 처럼 다룬다(죽은 키는 읽기가 무시 — 설정은 그대로 둔다).
 */

import type { ValidationIssue } from '../contracts/rich-text.ts'

export const GALLERY_COVERS = ['page_content', 'page_cover', 'property', 'none'] as const
export const GALLERY_SIZES = ['small', 'medium', 'large'] as const
export const GALLERY_ASPECTS = ['cover', 'contain'] as const

export type GalleryCover = (typeof GALLERY_COVERS)[number]
export type GallerySize = (typeof GALLERY_SIZES)[number]
export type GalleryAspect = (typeof GALLERY_ASPECTS)[number]

export type GalleryLayout = {
  readonly cover: GalleryCover
  readonly cover_size: GallerySize
  readonly cover_aspect: GalleryAspect
  /** `cover === 'property'` 일 때만 있다 — 미리보기로 쓰는 files 속성의 id. */
  readonly cover_property_id?: string
}

/** 본문에서 첫 이미지를 찾는 깊이의 상한(Y-1) — 앱의 카드와 공개 카드(PV-5)가 같은 값을 쓴다. */
export const GALLERY_COVER_MAX_DEPTH = 10

export const DEFAULT_GALLERY_LAYOUT: GalleryLayout = { cover: 'page_content', cover_size: 'medium', cover_aspect: 'cover' }

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v)

/**
 * 보드의 기본 레이아웃(BC-1) — 저장된 `cover` 가 없을 때 보드는 미리보기가 **없음**이다(지금 있는 보드의 모양이 바뀌지 않게). 크기 · 맞춤의
 * 기본은 갤러리와 같다. 저장된 값이 있으면(갤러리에서 고른 것도) 종류와 상관없이 그것이다.
 */
export const DEFAULT_BOARD_LAYOUT: GalleryLayout = { ...DEFAULT_GALLERY_LAYOUT, cover: 'none' }

/** 이 뷰 종류가 카드 미리보기를 그리는가 — 갤러리 · 보드. */
export const showsCardCovers = (viewType: string): boolean => viewType === 'gallery' || viewType === 'board'

/**
 * 저장된 `configuration` 에서 갤러리 레이아웃을 읽는다 — 없거나 모르는 값이면 기본값(읽기 경로는 너그럽다). `viewType` 이 보드면 `cover` 의
 * 기본이 'none' 이다(BC-1) — 안 주면 갤러리의 기본.
 */
export function readGalleryLayout(configuration: unknown, viewType?: string): GalleryLayout {
  const base = viewType === 'board' ? DEFAULT_BOARD_LAYOUT : DEFAULT_GALLERY_LAYOUT
  const g = (configuration as { gallery?: unknown } | null | undefined)?.gallery as Record<string, unknown> | undefined
  if (typeof g !== 'object' || g === null) return base
  const cover = isOneOf(GALLERY_COVERS, g.cover) ? g.cover : base.cover
  const propertyId = typeof g.cover_property_id === 'string' && g.cover_property_id !== '' ? g.cover_property_id : null
  const size = isOneOf(GALLERY_SIZES, g.cover_size) ? g.cover_size : base.cover_size
  const aspect = isOneOf(GALLERY_ASPECTS, g.cover_aspect) ? g.cover_aspect : base.cover_aspect
  // 'property' 인데 속성 id 가 없다(손상) — 미리보기 없음으로 읽는다
  if (cover === 'property') return propertyId === null ? { cover: 'none', cover_size: size, cover_aspect: aspect } : { cover, cover_size: size, cover_aspect: aspect, cover_property_id: propertyId }
  return { cover, cover_size: size, cover_aspect: aspect }
}

/** 바꾸려는 키만 보낸다(부분) — 모르는 키 · 모르는 값은 거부한다. 빈 객체도 거부한다(바꿀 것이 없다). */
export function validateGalleryPatch(raw: unknown, types?: ReadonlyMap<string, string>): ValidationIssue[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [{ path: 'gallery', message: '객체여야 합니다' }]
  const g = raw as Record<string, unknown>
  const keys = Object.keys(g)
  if (keys.length === 0) return [{ path: 'gallery', message: '바꿀 것이 없습니다' }]
  const issues: ValidationIssue[] = []
  for (const key of keys) {
    if (key === 'cover') {
      if (!isOneOf(GALLERY_COVERS, g.cover)) issues.push({ path: 'gallery.cover', message: `${GALLERY_COVERS.join(' · ')} 중 하나여야 합니다` })
    } else if (key === 'cover_size') {
      if (!isOneOf(GALLERY_SIZES, g.cover_size)) issues.push({ path: 'gallery.cover_size', message: `${GALLERY_SIZES.join(' · ')} 중 하나여야 합니다` })
    } else if (key === 'cover_aspect') {
      if (!isOneOf(GALLERY_ASPECTS, g.cover_aspect)) issues.push({ path: 'gallery.cover_aspect', message: `${GALLERY_ASPECTS.join(' · ')} 중 하나여야 합니다` })
    } else if (key === 'cover_property_id') {
      // 이 데이터베이스(데이터 소스)의 살아 있는 files 속성이어야 한다 — 남의 표 · 다른 타입 · 지운 속성의 id 는 거부(`types` 는 살아 있는 속성만 담는다)
      const id = g.cover_property_id
      if (typeof id !== 'string' || id === '') issues.push({ path: 'gallery.cover_property_id', message: '속성 id(글)여야 합니다' })
      else if (types !== undefined && types.get(id) !== 'files') issues.push({ path: 'gallery.cover_property_id', message: '이 데이터베이스의 파일 속성이어야 합니다' })
    } else {
      issues.push({ path: `gallery.${key}`, message: '모르는 키입니다' })
    }
  }
  return issues
}

/**
 * 지금 레이아웃 위에 바꾸려는 키만 얹는다. `validateGalleryPatch` 를 지난 값만. `cover` 가 'property' 가 아니면 속성 id 는 버린다(CHECK — 그때만 있다).
 * 합친 결과가 'property' 인데 id 가 없으면 `cover_property_id` 가 없는 채로 나온다 — 부르는 쪽이 `galleryMergeIssues` 로 거른다.
 */
export function mergeGalleryLayout(current: GalleryLayout, patch: Partial<GalleryLayout>): GalleryLayout {
  const cover = patch.cover ?? current.cover
  const base = {
    cover,
    cover_size: patch.cover_size ?? current.cover_size,
    cover_aspect: patch.cover_aspect ?? current.cover_aspect,
  }
  const propertyId = patch.cover_property_id ?? current.cover_property_id
  return cover === 'property' && propertyId !== undefined ? { ...base, cover_property_id: propertyId } : base
}

/** 합친 뒤의 일관성 — 'property' 면 속성이 있어야 하고, 속성을 보냈는데 미리보기가 'property' 가 아니면 거부한다. */
export function galleryMergeIssues(merged: GalleryLayout, patch: Partial<GalleryLayout>): ValidationIssue[] {
  if (merged.cover === 'property' && merged.cover_property_id === undefined) {
    return [{ path: 'gallery.cover_property_id', message: "미리보기가 '속성' 이면 파일 속성을 골라야 합니다" }]
  }
  if (merged.cover !== 'property' && patch.cover_property_id !== undefined) {
    return [{ path: 'gallery.cover_property_id', message: "미리보기가 '속성' 일 때만 속성을 고를 수 있습니다" }]
  }
  return []
}
