'use client'

/**
 * 공개 화면의 PDF 틀 — F-01-15 (PD-1 · 정본 §3.4 [보강 PD-1] ① ⑥)
 *
 * 올린 파일이면 브라우저의 PDF 뷰어(`<iframe>`)로 펼치고, 뷰어가 없는 브라우저(`navigator.pdfViewerEnabled === false` — 휴대폰 · 뷰어를 끈 브라우저)는
 * 카드(이름 · 크기 · 새 탭에서 열기 · 내려받기)다. 바깥 주소(`frameSrc` 가 없다)는 늘 카드다. 틀은 화면에 들어올 때 싣는다(`loading="lazy"`).
 * 서버가 그린 첫 화면은 틀이고, 뷰어가 없다고 알면 카드로 바꾼다 — 값이 없는 옛 브라우저는 카드로 본다(`!== true`).
 */

import { useSyncExternalStore } from 'react'

const noSubscription = (): (() => void) => () => undefined

export function PublicPdf({
  name,
  size,
  frameSrc,
  openHref,
  downloadHref,
  height,
}: {
  readonly name: string
  readonly size: string
  /** 틀에 넣을 우리 주소(`?view=pdf`) — 바깥 주소는 null(카드). */
  readonly frameSrc: string | null
  readonly openHref: string
  /** 내려받기 주소 — 바깥 주소는 null(새 탭에서 열기가 곧 그 주소다). */
  readonly downloadHref: string | null
  /** 저장한 높이(px) — 없으면 600px · 화면이 낮으면 화면 높이의 70%. */
  readonly height: number | null
}) {
  // 서버 · 하이드레이션의 첫 그리기는 같아야 한다 — 서버는 틀이라고 가정하고, 브라우저가 뷰어가 없다고 알려 주면 곧바로 카드로 바꾼다
  const viewer = useSyncExternalStore(
    noSubscription,
    () => (navigator as Navigator & { pdfViewerEnabled?: boolean }).pdfViewerEnabled === true,
    () => true,
  )

  const framed = frameSrc !== null && viewer
  const own = frameSrc !== null
  return (
    <div className="pub-pdf-box" data-state={framed ? 'frame' : 'card'}>
      <div className="pub-pdf-head">
        <span aria-hidden="true">📄</span>
        <span className="pub-pdf-name" title={name}>
          {name}
        </span>
        {size !== '' && <span className="pub-pdf-size">{size}</span>}
        <a className="pub-pdf-open" data-testid="public-pdf-open" href={openHref} target="_blank" rel="noopener noreferrer">
          새 탭에서 열기
        </a>
        {own && downloadHref !== null && (
          <a className="pub-pdf-download" data-testid="public-pdf-download" href={downloadHref} download={name}>
            내려받기
          </a>
        )}
      </div>
      {framed && (
        <iframe
          className="pub-pdf-frame"
          data-testid="public-pdf-frame"
          title={`PDF ${name}`}
          src={frameSrc}
          loading="lazy"
          referrerPolicy="no-referrer"
          style={{ height: height === null ? 'min(600px, 70vh)' : `${height}px` }}
        />
      )}
    </div>
  )
}
