'use client'

/**
 * 공개 화면의 "이미지 크게 보기" (IZ-1) — 서버가 그린 본문 이미지(`.pub-image img`)를 눌러(또는 Enter · Space) 연다. 링크 안의 그림은 링크가
 * 이긴다 · 깨진 그림은 열지 않는다. 목록은 열 때의 화면에서 문서 순서로(접힌 토글 안의 것도 DOM 에 있다). 보는 창은 처음 열 때 받는다.
 */

import { useEffect, useState, type ComponentType } from 'react'

import type { ViewerImage } from '../image-viewer'

const SELECTOR = '.pub-image img'

type Open = { readonly Viewer: ComponentType<{ images: readonly ViewerImage[]; start: number; onClose: () => void }>; readonly images: ViewerImage[]; readonly start: number; readonly opener: HTMLElement }

export function PublicImageViewer() {
  const [open, setOpen] = useState<Open | null>(null)

  useEffect(() => {
    const onActivate = (event: Event) => {
      const target = event.target
      if (!(target instanceof HTMLImageElement) || !target.matches(SELECTOR) || target.closest('a')) return
      if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return
      if (target.complete && target.naturalWidth === 0) return
      event.preventDefault()
      const all = Array.from(document.querySelectorAll<HTMLImageElement>(SELECTOR))
      const images = all.map((img) => {
        const src = img.getAttribute('src') ?? ''
        // 올린 파일은 우리 토큰 경로다 — 바깥 주소는 늘 `http(s):` 로 시작한다
        return { src, alt: img.alt, caption: img.closest('figure')?.querySelector('figcaption')?.textContent ?? '', external: !src.startsWith('/') }
      })
      void import('../image-viewer').then((m) => setOpen({ Viewer: m.ImageViewer, images, start: all.indexOf(target), opener: target }))
    }
    document.addEventListener('click', onActivate)
    document.addEventListener('keydown', onActivate)
    return () => {
      document.removeEventListener('click', onActivate)
      document.removeEventListener('keydown', onActivate)
    }
  }, [])

  if (open === null) return null
  const close = () => {
    setOpen(null)
    open.opener.focus({ preventScroll: true })
  }
  return <open.Viewer images={open.images} start={open.start} onClose={close} />
}
