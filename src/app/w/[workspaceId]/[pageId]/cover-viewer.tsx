/**
 * 페이지 커버의 "크게 보기" (IZ-2 · F-02-06) — 처음 누를 때 받는다(`page-cover.tsx`). 그림 하나 · 캡션 없음. 바깥 주소면 "원본 열기",
 * 올린 파일이면 "내려받기".
 */

import type { ReactNode } from 'react'

import { ImageViewer } from '@/app/image-viewer'

export function coverViewer(src: string, external: boolean, onClose: () => void): ReactNode {
  const image = { src, alt: '페이지 커버', caption: '', external, ...(external ? {} : { download: `${src}?download=1` }) }
  return <ImageViewer images={[image]} start={0} onClose={onClose} />
}
