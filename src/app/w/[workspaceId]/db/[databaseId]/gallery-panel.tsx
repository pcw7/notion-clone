'use client'

/**
 * 갤러리의 "카드" 패널 (F-04-05 · 정본 §3.6) — `view-toolbar.tsx` 에서 나눔 (HC-8). 단추를 누를 때에야 읽는다(번들 예산).
 */

import { GALLERY_ASPECTS, GALLERY_COVERS, GALLERY_SIZES, type GalleryLayout } from '@/lib/database/gallery'
import type { ViewColumn } from '@/lib/database/view-columns'
import { FIELD, Popover } from './group-controls'

const COVER_LABEL: Readonly<Record<GalleryLayout['cover'], string>> = { page_content: '본문의 첫 이미지', page_cover: '페이지 커버', property: '속성', none: '없음' }
/** 고르개의 값 — 파일 속성은 `property:<id>`(GF-1). */
const PROPERTY_COVER_PREFIX = 'property:'
const SIZE_LABEL: Readonly<Record<GalleryLayout['cover_size'], string>> = { small: '작게', medium: '보통', large: '크게' }
const ASPECT_LABEL: Readonly<Record<GalleryLayout['cover_aspect'], string>> = { cover: '채우기', contain: '전체 보이기' }

/**
 * 갤러리의 카드 미리보기 · 크기 · 맞춤(2f-2 · F-04-05). 고르는 즉시 그 키 하나만 저장한다(서버가 지금 값 위에 합친다 — 다른 사람이 바꾼
 * 키를 덮지 않는다). 레이아웃은 뷰의 설정이라 `edit_structure` 다 — 없는 사람에게는 잠긴 채로 보여 준다. 미리보기가 "없음"이면 맞춤은
 * 뜻이 없어 잠근다.
 */
export default function GalleryPanel({
  layout,
  columns,
  locked,
  onSave,
  onClose,
}: {
  layout: GalleryLayout
  /** 이 표의 컬럼 — 그중 files 속성이 미리보기 후보다(GF-1 · "속성: 이름"). */
  columns: readonly ViewColumn[]
  locked: boolean
  onSave: (patch: Partial<GalleryLayout>) => Promise<boolean>
  onClose: () => void
}) {
  const fileColumns = columns.filter((c) => c.type === 'files')
  // 고른 속성이 지워졌거나 files 가 아니게 됐으면 읽기가 '없음' 처럼 다룬다 — 고르개도 그렇게 보인다
  const coverValue =
    layout.cover === 'property'
      ? fileColumns.some((c) => c.propertyId === layout.cover_property_id)
        ? `${PROPERTY_COVER_PREFIX}${layout.cover_property_id}`
        : 'none'
      : layout.cover
  return (
    <Popover label="카드" testId="db-gallery-layout-panel" onClose={onClose}>
      <label className="flex items-center gap-2 text-sm">
        미리보기
        <select
          aria-label="카드 미리보기"
          data-testid="db-gallery-cover-select"
          value={coverValue}
          disabled={locked}
          onChange={(e) => {
            const v = e.target.value
            void onSave(
              v.startsWith(PROPERTY_COVER_PREFIX)
                ? { cover: 'property', cover_property_id: v.slice(PROPERTY_COVER_PREFIX.length) }
                : { cover: v as GalleryLayout['cover'] },
            )
          }}
          className={FIELD}
        >
          {GALLERY_COVERS.filter((c) => c !== 'property').map((c) => (
            <option key={c} value={c}>
              {COVER_LABEL[c]}
            </option>
          ))}
          {fileColumns.map((c) => (
            <option key={c.propertyId} value={`${PROPERTY_COVER_PREFIX}${c.propertyId}`} data-testid="db-gallery-cover-property-option">
              {COVER_LABEL.property}: {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        카드 크기
        <select
          aria-label="카드 크기"
          data-testid="db-gallery-size-select"
          value={layout.cover_size}
          disabled={locked}
          onChange={(e) => void onSave({ cover_size: e.target.value as GalleryLayout['cover_size'] })}
          className={FIELD}
        >
          {GALLERY_SIZES.map((c) => (
            <option key={c} value={c}>
              {SIZE_LABEL[c]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        이미지 맞춤
        <select
          aria-label="이미지 맞춤"
          data-testid="db-gallery-aspect-select"
          value={layout.cover_aspect}
          disabled={locked || layout.cover === 'none'}
          onChange={(e) => void onSave({ cover_aspect: e.target.value as GalleryLayout['cover_aspect'] })}
          className={FIELD}
        >
          {GALLERY_ASPECTS.map((c) => (
            <option key={c} value={c}>
              {ASPECT_LABEL[c]}
            </option>
          ))}
        </select>
      </label>
    </Popover>
  )
}
