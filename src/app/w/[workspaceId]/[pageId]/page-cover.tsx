'use client'

/**
 * 페이지 커버 — 배너 · 추가 · 바꾸기 · 지우기 (34번 트랙 PC-1 · F-02-06 · 정본 §3.4 [보강 PC-1] ⑤)
 *
 * 노션과 같은 흐름이다(F-02-06 시나리오):
 *   · 커버가 없으면 머리에 마우스를 올릴 때 "아이콘 추가" 옆에 **"커버 추가"** — 누르면 내장 커버 하나를 **무작위로 곧바로** 단다
 *     (고르개를 열지 않는다 — 노션의 Add cover)
 *   · 커버가 있으면 상단 바 아래 **전체 폭 배너** — 마우스를 올리면 "커버 바꾸기"(고르개 — 내장 · 링크 탭 · 지우기)
 *   · 고칠 수 없으면(권한 · 잠금) 바꾸는 버튼이 없다. 서버도 거부한다(`setPageCover`). 그림 커버의 **"크게 보기"** 만은 볼 수만 있어도 선다(IZ-2)
 *
 * 배너(본문 칸 밖)와 "커버 추가"(머리 안 — 아이콘 칸의 줄)는 자리가 떨어져 있어 상태를 공급자(`PageCoverProvider`)가 쥔다. 아이콘 칸은
 * 커버가 있으면 배너 아래 끝에 걸친다(`useHasPageCover`).
 *
 * 저장은 고를 때마다 곧바로(`PATCH` 의 `cover`) — 화면은 먼저 바꾸고, 거부되면 마지막으로 저장된 값으로 되돌리고 까닭을 말한다(아이콘과
 * 같다). 다른 곳에서 바뀌어 서버 렌더가 새 값을 주면 따라간다.
 */

import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'

import {
  COVER_FALLBACK_BACKGROUND,
  COVER_GALLERY,
  DEFAULT_COVER_POSITION,
  coverBackground,
  coverOverflow,
  dragCoverPosition,
  isRepositionable,
  pageCoverKey,
  parsePageCoverInput,
  randomGalleryCover,
  samePageCover,
  type PageCover,
} from '@/lib/block/page-cover'
import { imageContentPath } from '@/lib/block/image'
import { ALLOWED_IMAGE_MIME } from '@/lib/file/limits'
import { uploadImageFile } from '@/lib/file/upload-client'
// 상태 통로는 따로 둔다(BD-2) — 아이콘 칸이 이 모듈 전체를 끌고 오지 않게
import { CoverContext, type CoverState } from './page-cover-context'

const MESSAGES: Record<string, string> = {
  locked: '잠긴 페이지입니다 — 잠금을 풀어야 커버를 바꿀 수 있습니다.',
  forbidden: '이 페이지를 고칠 권한이 없습니다.',
  invalid_cover: '커버는 내장 커버 · http(s) 이미지 주소 · 이 워크스페이스에 올린 이미지여야 합니다.',
  invalid_cover_position: '위치는 그림 커버(올린 이미지 · 이미지 주소)에만 정할 수 있습니다.',
}

export function PageCoverProvider({
  workspaceId,
  pageId,
  initialCover,
  initialPosition,
  readOnly,
  children,
}: {
  workspaceId: string
  pageId: string
  initialCover: PageCover | null
  /** 커버의 세로 위치(PC-3 · `PageDetail.coverPosition`). */
  initialPosition: number
  /** 고칠 수 없다 — 볼 수만 있거나 잠긴 페이지. */
  readOnly: boolean
  children: ReactNode
}) {
  const router = useRouter()
  const [cover, setCover] = useState<PageCover | null>(initialCover)
  const [error, setError] = useState<string | null>(null)
  /** 마지막으로 서버에 반영된 값. */
  const saved = useRef<PageCover | null>(initialCover)
  const [position, setPosition] = useState(initialPosition)
  const savedPosition = useRef(initialPosition)

  // 다른 곳에서 바뀌어 서버 렌더가 새 값을 주면 따라간다(저장된 값이 달라졌을 때만 — 아이콘과 같은 규칙).
  useEffect(() => {
    if (!samePageCover(initialCover, saved.current)) {
      saved.current = initialCover
      setCover(initialCover)
    }
  }, [initialCover])
  useEffect(() => {
    if (initialPosition !== savedPosition.current) {
      savedPosition.current = initialPosition
      setPosition(initialPosition)
    }
  }, [initialPosition])

  const save = useCallback(
    async (next: PageCover | null): Promise<void> => {
      if (readOnly) return
      setError(null)
      setCover(next)
      // 커버가 바뀌면 위치는 가운데부터(서버도 지운다 — 다른 그림의 위치는 뜻이 없다)
      const positionBefore = savedPosition.current
      setPosition(DEFAULT_COVER_POSITION)
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ cover: next }),
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: unknown }
          setError(MESSAGES[String(data.error)] ?? '커버를 저장하지 못했습니다.')
          setCover(saved.current)
          setPosition(positionBefore)
          return
        }
        saved.current = next
        savedPosition.current = DEFAULT_COVER_POSITION
        router.refresh()
      } catch {
        setError('연결에 실패했습니다.')
        setCover(saved.current)
        setPosition(positionBefore)
      }
    },
    [pageId, readOnly, router, workspaceId],
  )

  /** 위치 저장(PC-3) — 화면은 먼저 옮기고 거부되면 마지막으로 저장된 위치로. */
  const savePosition = useCallback(
    async (next: number): Promise<void> => {
      if (readOnly) return
      setError(null)
      setPosition(next)
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ coverPosition: next }),
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: unknown }
          setError(MESSAGES[String(data.error)] ?? '위치를 저장하지 못했습니다.')
          setPosition(savedPosition.current)
          return
        }
        const body = (await res.json().catch(() => ({}))) as { page?: { coverPosition?: unknown } }
        const stored = typeof body.page?.coverPosition === 'number' ? body.page.coverPosition : next
        savedPosition.current = stored
        setPosition(stored)
        router.refresh()
      } catch {
        setError('연결에 실패했습니다.')
        setPosition(savedPosition.current)
      }
    },
    [pageId, readOnly, router, workspaceId],
  )

  const value = useMemo<CoverState>(
    () => ({ workspaceId, cover, position, readOnly, error, save, savePosition }),
    [workspaceId, cover, position, readOnly, error, save, savePosition],
  )
  return <CoverContext.Provider value={value}>{children}</CoverContext.Provider>
}

function CoverError({ error }: { error: string | null }) {
  if (error === null) return null
  return (
    <p role="alert" className="text-sm text-red-600">
      {error}
    </p>
  )
}

/** 머리의 "커버 추가" — 아이콘 칸의 줄에 선다(`PageIconControl` 의 `actions`). 커버가 있거나 고칠 수 없으면 없다. */
export function PageCoverAddButton() {
  const state = useContext(CoverContext)
  if (state === null || state.readOnly || state.cover !== null) return null
  return (
    <>
      <button
        type="button"
        data-testid="page-cover-add"
        onClick={() => void state.save(randomGalleryCover())}
        className="rounded px-1.5 py-0.5 text-sm text-neutral-400 opacity-0 hover:bg-neutral-100 hover:text-neutral-600 focus-visible:opacity-100 group-hover/header:opacity-100 touch:opacity-100 dark:hover:bg-neutral-800"
      >
        ▭ 커버 추가
      </button>
      <CoverError error={state.error} />
    </>
  )
}

/** 상단 바 아래의 배너 — 커버가 있을 때만. 페이지는 전체 폭 · 피크는 패널 폭의 낮은 판. */
export function PageCoverBanner({ frame }: { frame: 'page' | 'peek' }) {
  const state = useContext(CoverContext)
  const [open, setOpen] = useState(false)
  /** 위치 조정 중의 위치(PC-3) — null 이면 조정하지 않는다. 저장하면 공급자로 넘긴다. */
  const [draft, setDraft] = useState<number | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const bannerRef = useRef<HTMLDivElement | null>(null)
  const drag = useRef<{ readonly startY: number; readonly from: number; readonly overflow: number } | null>(null)
  /** 크게 보기(IZ-2 · 정본 §3.4 [보강 IZ-2]) — 창은 처음 누를 때 받는다. */
  const [viewing, setViewing] = useState<ReactNode>(null)
  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])
  const isTrigger = useCallback((target: EventTarget | null) => target instanceof Node && !!triggerRef.current?.contains(target), [])
  if (state === null || state.cover === null) return null
  const { cover } = state
  const repositioning = draft !== null && isRepositionable(cover)
  const shownPosition = repositioning ? draft : state.position
  /** 크게 볼 그림의 주소 — 내장 커버(색 · 무늬)는 없다. */
  const picture = cover.type === 'external' ? cover.url : cover.type === 'file' ? imageContentPath(state.workspaceId, cover.file_id) : null


  /** 가로를 꽉 채운 그림이 배너보다 얼마나 높은가 — 그림을 아직 못 불러왔으면 0(옮길 것이 없다). */
  const overflowNow = (): number => {
    const banner = bannerRef.current
    const img = banner?.querySelector('img')
    if (!banner || !img) return 0
    const r = banner.getBoundingClientRect()
    return coverOverflow(img.naturalWidth, img.naturalHeight, r.width, r.height)
  }
  const finish = (save: boolean): void => {
    if (save && draft !== null) void state.savePosition(draft)
    setDraft(null)
    drag.current = null
  }

  return (
    <div className="relative w-full shrink-0">
      <div
        ref={bannerRef}
        data-testid="page-cover"
        data-page-cover={pageCoverKey(cover)}
        data-cover-position={shownPosition}
        role="group"
        aria-label="페이지 커버"
        className={`group/cover relative w-full overflow-hidden ${frame === 'page' ? 'h-[30vh] max-h-[280px] min-h-[120px]' : 'h-[120px] rounded-md'}`}
        style={{ background: cover.type === 'gallery' ? coverBackground(cover) : COVER_FALLBACK_BACKGROUND }}
      >
        {cover.type === 'external' && <CoverImage key={cover.url} src={cover.url} position={shownPosition} />}
        {/* 올린 이미지(PC-2) — 세션으로 인증되는 워크스페이스의 파일 경로(이미지 블록 · 아이콘과 같다 · 주소는 파생값) */}
        {cover.type === 'file' && <CoverImage key={cover.file_id} src={imageContentPath(state.workspaceId, cover.file_id)} position={shownPosition} />}
        {repositioning && (
          // 위치 조정(PC-3) — 위아래로 끌거나 화살표(위 · 아래)로 옮긴다 · Enter 저장 · Esc 취소. 그림을 아래로 끌면 위쪽이 드러난다.
          <div
            data-testid="page-cover-reposition-surface"
            role="slider"
            aria-label="커버의 세로 위치"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(draft * 100)}
            tabIndex={0}
            onPointerDown={(e) => {
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { startY: e.clientY, from: draft, overflow: overflowNow() }
            }}
            onPointerMove={(e) => {
              const d = drag.current
              if (d !== null) setDraft(dragCoverPosition(d.from, e.clientY - d.startY, d.overflow))
            }}
            onPointerUp={(e) => {
              // 놓은 자리가 마지막 위치다 — 끄는 동안의 갱신(pointermove)은 연속 우선순위라 다음 작업으로 미뤄 그려질 수 있다. 놓기(이산
              // 이벤트)에서 한 번 더 정하면 곧바로 그려져, 놓은 뒤의 읽기 · Enter · "위치 저장" 이 늘 마지막 값을 본다(PC-3 — 부하에서 놓은
              // 직후에 읽은 위치가 한 칸 늦었다: 화면 0.4908 · 저장 0.4897).
              const d = drag.current
              if (d !== null) setDraft(dragCoverPosition(d.from, e.clientY - d.startY, d.overflow))
              drag.current = null
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                setDraft((v) => Math.min(1, Math.max(0, (v ?? DEFAULT_COVER_POSITION) + (e.key === 'ArrowUp' ? 0.05 : -0.05))))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                finish(true)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                finish(false)
              }
            }}
            className="absolute inset-0 flex cursor-move touch-none select-none items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-blue-500"
          >
            <span className="rounded bg-black/50 px-2 py-1 text-xs text-white">끌어서 위치를 맞추세요</span>
          </div>
        )}
        {(!state.readOnly || picture !== null) && (
          <div
            className={`absolute bottom-3 right-4 z-10 flex gap-1 ${repositioning ? '' : 'opacity-0 focus-within:opacity-100 group-hover/cover:opacity-100 touch:opacity-100'}`}
          >
            {repositioning ? (
              <>
                <button type="button" data-testid="page-cover-reposition-save" onClick={() => finish(true)} className={COVER_BUTTON}>
                  위치 저장
                </button>
                <button type="button" data-testid="page-cover-reposition-cancel" onClick={() => finish(false)} className={COVER_BUTTON}>
                  취소
                </button>
              </>
            ) : (
              <>
                {picture !== null && (
                  <button
                    type="button"
                    data-testid="page-cover-view"
                    aria-haspopup="dialog"
                    // 창은 처음 누를 때 받는다(IZ-2) — 받지 못하면 아무 일도 없고 다시 누를 수 있다
                    onClick={(e) => {
                      const opener = e.currentTarget
                      setOpen(false)
                      const close = () => {
                        setViewing(null)
                        opener.focus({ preventScroll: true })
                      }
                      void import('./cover-viewer').then(
                        (m) => setViewing(m.coverViewer(picture, cover.type === 'external', close)),
                        () => undefined,
                      )
                    }}
                    className={COVER_BUTTON}
                  >
                    크게 보기
                  </button>
                )}
                {!state.readOnly && (
                  <button
                    ref={triggerRef}
                    type="button"
                    data-testid="page-cover-change"
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    onClick={() => setOpen((v) => !v)}
                    className={COVER_BUTTON}
                  >
                    커버 바꾸기
                  </button>
                )}
                {!state.readOnly && isRepositionable(cover) && (
                  <button
                    type="button"
                    data-testid="page-cover-reposition"
                    onClick={() => {
                      setOpen(false)
                      setDraft(state.position)
                    }}
                    className={COVER_BUTTON}
                  >
                    위치 조정
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {open && !state.readOnly && !repositioning && (
        <CoverPicker
          workspaceId={state.workspaceId}
          current={cover}
          onPick={(next) => {
            close(true)
            void state.save(next)
          }}
          onRemove={() => {
            setOpen(false)
            void state.save(null)
          }}
          onClose={close}
          isTrigger={isTrigger}
        />
      )}
      <div className={frame === 'page' ? 'px-6' : ''}>
        <CoverError error={state.error} />
      </div>
      {viewing}
    </div>
  )
}

const COVER_BUTTON =
  'rounded bg-white/90 px-2 py-1 text-xs text-neutral-700 shadow-sm hover:bg-white dark:bg-neutral-900/90 dark:text-neutral-200 dark:hover:bg-neutral-900'

/**
 * 그림 커버 — 가로 꽉 · 잘라 채움 · 세로 위치(PC-3 — `object-position` 의 세로 %) · referrer 를 보내지 않는다(아이콘과 같다) · 못 불러오면
 * 회색 판(배너의 바탕).
 */
function CoverImage({ src, position }: { src: string; position: number }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  // 외부 주소를 그대로 그린다 — next/image 의 최적화 서버를 거치지 않는다(임의의 호스트 · 아이콘과 같다).
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setFailed(true)}
      className="pointer-events-none h-full w-full object-cover"
      style={{ objectPosition: `center ${position * 100}%` }}
    />
  )
}

function CoverPicker({
  workspaceId,
  current,
  onPick,
  onRemove,
  onClose,
  isTrigger,
}: {
  workspaceId: string
  current: PageCover
  onPick(next: PageCover): void
  onRemove(): void
  onClose(restoreFocus: boolean): void
  isTrigger(target: EventTarget | null): boolean
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [tab, setTab] = useState<'gallery' | 'upload' | 'link'>(current.type === 'external' ? 'link' : current.type === 'file' ? 'upload' : 'gallery')
  const [url, setUrl] = useState(current.type === 'external' ? current.url : '')
  const [urlError, setUrlError] = useState<string | null>(null)

  // 바깥을 누르면 닫는다 — 이 고르개를 연 트리거는 건너뛴다(트리거의 click 이 닫는다).
  useEffect(() => {
    const onDown = (event: PointerEvent): void => {
      if (!rootRef.current || rootRef.current.contains(event.target as Node) || isTrigger(event.target)) return
      onClose(false)
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [onClose, isTrigger])

  const submitUrl = (): void => {
    const parsed = parsePageCoverInput({ type: 'external', url })
    if (parsed === undefined || parsed === null) {
      setUrlError('http:// 나 https:// 로 시작하는 이미지 주소를 넣어 주세요.')
      return
    }
    onPick(parsed)
  }

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label="커버"
      data-testid="page-cover-picker"
      onBlur={(e) => {
        const next = e.relatedTarget
        if (next instanceof Node && !e.currentTarget.contains(next) && !isTrigger(next)) onClose(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onClose(true)
        }
      }}
      className="absolute right-4 top-full z-30 mt-2 flex w-[26rem] max-w-[calc(100vw-2rem)] flex-col gap-2 popover-surface p-2"
    >
      <div className="flex items-center justify-between px-1">
        <div role="tablist" aria-label="커버 종류" className="flex gap-1">
          {(
            [
              ['gallery', '내장'],
              ['upload', '올리기'],
              ['link', '링크'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              data-testid={`page-cover-tab-${key}`}
              onClick={() => setTab(key)}
              className={`rounded px-2 py-1 text-sm ${tab === key ? 'bg-neutral-100 font-medium dark:bg-neutral-800' : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          data-testid="page-cover-remove"
          onClick={onRemove}
          className="rounded px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
        >
          지우기
        </button>
      </div>
      {tab === 'gallery' ? (
        <div role="group" aria-label="내장 커버" className="grid grid-cols-4 gap-2 p-1">
          {COVER_GALLERY.map((entry) => {
            const selected = current.type === 'gallery' && current.gallery === entry.id
            return (
              <button
                key={entry.id}
                type="button"
                data-testid="page-cover-gallery"
                data-gallery={entry.id}
                aria-label={entry.label}
                aria-pressed={selected}
                title={entry.label}
                onClick={() => onPick({ type: 'gallery', gallery: entry.id })}
                className={`h-14 rounded ${selected ? 'ring-2 ring-blue-500 ring-offset-1' : 'hover:opacity-80'}`}
                style={{ background: entry.background }}
              />
            )
          })}
        </div>
      ) : tab === 'upload' ? (
        <UploadPanel workspaceId={workspaceId} onPick={onPick} />
      ) : (
        <form
          className="flex flex-col gap-2 p-1"
          onSubmit={(e) => {
            e.preventDefault()
            submitUrl()
          }}
        >
          <input
            type="url"
            data-testid="page-cover-url"
            aria-label="이미지 주소"
            placeholder="https://… 이미지 주소"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value)
              setUrlError(null)
            }}
            className="rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700"
          />
          {urlError !== null && (
            <p role="alert" className="text-xs text-red-600">
              {urlError}
            </p>
          )}
          <button
            type="submit"
            data-testid="page-cover-url-submit"
            className="self-end rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700"
          >
            커버로
          </button>
        </form>
      )}
    </div>
  )
}

/**
 * "올리기" 탭(PC-2) — 파일을 올리고 그 파일 id 를 커버로 넘긴다(아이콘의 이미지 탭과 같은 `uploadImageFile`). 올리는 동안 고르개가 닫혀도
 * (바깥을 눌렀다) 끝난 응답을 넘기지 않는다 — 닫은 사람이 고른 것이 아니다.
 */
function UploadPanel({ workspaceId, onPick }: { workspaceId: string; onPick(next: PageCover): void }) {
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const upload = async (file: File): Promise<void> => {
    setError(null)
    setUploading(true)
    const outcome = await uploadImageFile(workspaceId, file)
    if (!alive.current) return
    setUploading(false)
    if (!outcome.ok) {
      setError(outcome.message)
      return
    }
    onPick({ type: 'file', file_id: outcome.fileId })
  }

  return (
    <div role="tabpanel" aria-label="올리기" data-testid="page-cover-upload-panel" className="flex flex-col gap-1 p-1">
      <button
        type="button"
        data-testid="page-cover-upload"
        disabled={uploading}
        onClick={() => fileRef.current?.click()}
        className="rounded border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
      >
        {uploading ? '올리는 중…' : '파일 올리기'}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept={ALLOWED_IMAGE_MIME.join(',')}
        data-testid="page-cover-upload-input"
        tabIndex={-1}
        aria-hidden
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          // 같은 파일을 다시 고를 수 있게 비운다(같은 값이면 change 가 오지 않는다).
          e.target.value = ''
          if (file !== undefined) void upload(file)
        }}
      />
      <p className="text-xs text-neutral-500">PNG · JPEG · GIF · WebP, 5MB 까지. 가로로 넓은 그림(1500px 이상)이 잘 맞습니다.</p>
      {error !== null && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}
