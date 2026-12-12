'use client'

/**
 * 카드의 미리보기 자리 — 갤러리 카드와 보드 카드가 같이 쓴다(BC-1 · F-04-04 · F-04-05).
 *
 * 그림이면 `<img>`(맞춤은 레이아웃의 `cover_aspect`) · 내장 커버(PC-5)면 배경 · 없으면 빈 자리(카드 높이를 지킨다). 깨진 그림을 기억하는 곳은
 * 부르는 쪽이다(`isBroken` · `onBroken` — 같은 주소를 다시 묻지 않는다).
 */

import type { CardCover } from '@/lib/database/gallery-covers'
import type { GalleryLayout } from '@/lib/database/gallery'

export function CardCoverBox({
  cover,
  aspect,
  className,
  testId,
  imageTestId,
  isBroken,
  onBroken,
}: {
  cover: CardCover | undefined
  aspect: GalleryLayout['cover_aspect']
  /** 자리의 크기 · 모양(높이 · 모서리). */
  className: string
  testId: string
  imageTestId: string
  isBroken: (src: string) => boolean
  onBroken: (src: string) => void
}) {
  // 내장 커버(PC-5) — 단색 · 그라디언트는 그림이 아니라 자리의 배경이다
  const background = cover !== undefined && typeof cover !== 'string' ? cover.background : null
  const src = typeof cover === 'string' ? cover : null
  return (
    <div
      data-testid={testId}
      className={`w-full shrink-0 bg-neutral-100 dark:bg-neutral-900 ${className}`}
      {...(background === null ? {} : { 'data-cover-background': '', style: { background } })}
    >
      {src !== null && !isBroken(src) && (
        // eslint-disable-next-line @next/next/no-img-element -- 우리 파일 경로(세션 인증)와 외부 URL 을 그대로 그린다. 썸네일 파이프라인은 아직이다(§7).
        <img
          src={src}
          alt=""
          loading="lazy"
          data-testid={imageTestId}
          // 화면이 붙기(hydration) 전에 이미 깨진 이미지에는 `onError` 가 오지 않는다 — 붙는 순간 한 번 본다(`complete` 인데 폭이
          // 0 이면 깨졌다). 서버 렌더가 `<img>` 를 내보내므로 브라우저는 스크립트보다 먼저 그것을 받는다(#219 의 전체 판이 잡았다).
          ref={(el) => {
            if (el !== null && el.complete && el.naturalWidth === 0) onBroken(src)
          }}
          onError={() => onBroken(src)}
          className={`h-full w-full ${aspect === 'contain' ? 'object-contain' : 'object-cover'}`}
        />
      )}
    </div>
  )
}
