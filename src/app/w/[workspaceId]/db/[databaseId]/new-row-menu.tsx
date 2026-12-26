'use client'

/**
 * `New ▾` — 템플릿 6c-4조각 (F-08-02 · F-08-03)
 *
 * 정본: 08-templates-automation.md
 *   F-08-02 *"`New ▾`에서 해당 템플릿 선택 시 그 상태로 새 행 생성."*
 *   F-08-03 *"`New ▾` → 템플릿 우측 `•••` → `Set as default` … 이후 그 뷰의 `New` 클릭은 템플릿이 적용된 페이지를
 *            바로 연다."* · *"기본 템플릿이 지정되면 템플릿 선택 메뉴를 건너뛴다."*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 버튼 둘 — 누르면 만들고, 화살표는 고르게 한다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 주 버튼은 **기본 템플릿이 있으면 그것으로, 없으면 빈 항목으로** 곧바로 만든다 — 08 의 "메뉴를 건너뛴다"가 그것이다.
 * 라벨이 그 이름을 말한다(`newRowLabel`). 화살표는 목록을 연다: 빈 항목 · 템플릿들 · 그리고 뷰의 기본 지정.
 *
 * **만드는 일은 부르는 쪽이 한다**(`onCreate`). 표는 행을 끝에 붙이고 제목 칸을 열고, 보드는 그 열의 값을 함께
 * 보내 카드를 그 열에 세운다 — 만든 행을 어디에 끼울지는 각자의 상태가 안다. 이 컴포넌트는 **무엇으로** 만들지만
 * 정한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 기본 지정은 뷰의 것이다 — 그래서 여기 있다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 템플릿 자체는 표(data source)의 것이라 도구줄의 "템플릿" 패널이 관리한다(6c-3). 그런데 **기본 템플릿은 뷰의
 * 것**이다(`view.default_template_page_id` · §3.2-35) — 같은 표의 보드 뷰와 표 뷰가 다른 기본을 가질 수 있다.
 * 그래서 지정은 그 뷰의 `New` 옆에 둔다. 08 의 "This view only / All views" 다이얼로그는 없다 — 지정은 뷰별뿐이다.
 *
 * 목록은 열 때 받는다(`template-panel.tsx` 와 같은 이유 · 같은 API).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 반복 — 템플릿 `•••` → 반복… (65번 트랙 RP-2 · F-08-04)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 08 *"템플릿 항목 hover 시 `•••`(… / Repeat)"*. 반복이 걸린 템플릿은 이름 아래에 🔁 와 요약("매주 월요일 오전 9:00") · 멈췄으면 까닭을
 * 보인다 — 목록이 규칙을 함께 싣는다(`GET …/templates` 의 `repeat` — 템플릿마다 묻지 않는다). `•••` 는 반복을 정할 수 있는 사람
 * (`canSetRepeat`)에게만 선다 — 요약은 누구에게나 보인다. 정하는 화면은 지연 로드이고 이 층 안에서 목록 자리를 바꿔 그린다. Esc 는 한 겹씩
 * 닫는다(반복 화면 → `•••` 메뉴 → 목록) — 닫으면 그것을 연 단추로 포커스가 돌아간다.
 */

import { useEffect, useRef, useState } from 'react'

import { UNTITLED_TEMPLATE, type DefaultTemplate } from '@/lib/database/new-row'
import * as api from './table-api'
import * as panelsApi from './table-api-panels'
import { PageIconView } from '../../page-icon-view'
import { AnchoredLayer, containsAcrossLayers } from '../../anchored-layer'
import dynamic from 'next/dynamic'
import { TemplateRepeatEditorLazy } from './template-repeat-lazy'

// 🔁 요약 줄(BD-5) — 목록을 연 뒤 템플릿 목록이 온 다음에야 선다. 요약 서식 모듈(`repeat-summary`)을 처음 화면에 싣지 않고, 목록을 여는 순간 받기 시작한다
const loadRepeatLine = () => import('./template-repeat-line').then((m) => m.TemplateRepeatLine)
const TemplateRepeatLine = dynamic(loadRepeatLine, { ssr: false })

export function NewRowMenu(props: {
  workspaceId: string
  viewId: string
  dataSourceId: string
  /** 이 뷰의 기본 템플릿. 주 버튼이 이것으로 만든다. */
  defaultTemplate: DefaultTemplate | null
  /** 기본 템플릿을 바꿀 수 있는가(`edit_structure` — 뷰를 고치는 일이다). */
  canSetDefault: boolean
  /**
   * 템플릿 목록을 열 수 있는가(6f-2b-2) — 목록은 표를 보는 일이다. "만들기만"(모든 행을 볼 수 없다)이면 화살표를 세우지 않는다 — 주 버튼은
   * 그대로 뷰의 기본 템플릿으로 만든다(만드는 것과 같은 권한).
   */
  canPickTemplate: boolean
  /**
   * 템플릿의 반복을 정할 수 있는가(RP-2) — 표의 구조를 고치고 행을 만들 수 있다(`edit_structure` + `create_child` · 서버가 다시 묻는다).
   * 아니면 `•••` 를 세우지 않는다. 🔁 요약은 이것과 상관없이 보인다.
   */
  canSetRepeat?: boolean
  /** 만들고 있는 중이면 두 버튼 모두 누를 수 없다. */
  busy: boolean
  /** 무엇으로 만들지 — 템플릿 id 또는 빈 항목(`null`). */
  onCreate: (templateId: string | null) => void
  onDefaultChange: (next: DefaultTemplate | null) => void
  /** 주 버튼의 글자와 이름(스크린 리더). 표는 `newRowLabel`, 보드 열은 `+`. */
  label: string
  ariaLabel?: string
  /** 목록이 펼쳐지는 쪽. 보드의 오른쪽 열에서 왼쪽 기준으로 열면 화면 밖으로 나간다. */
  align?: 'left' | 'right'
  /** 표의 꼬리줄과 보드의 열이 다른 testid 를 쓴다(기존 e2e 가 그 이름으로 누른다). */
  testId: string
}) {
  const { workspaceId, viewId, dataSourceId, defaultTemplate, canSetDefault, busy, onCreate, onDefaultChange } = props
  const [open, setOpen] = useState(false)
  const [templates, setTemplates] = useState<api.TemplateJson[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** `•••` 메뉴가 열린 템플릿 · 반복을 정하고 있는 템플릿(RP-2). */
  const [moreFor, setMoreFor] = useState<string | null>(null)
  const [repeatFor, setRepeatFor] = useState<api.TemplateJson | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const moreRefs = useRef(new Map<string, HTMLButtonElement>())
  const repeatItemRef = useRef<HTMLButtonElement>(null)
  /** 목록으로 돌아온 뒤 포커스를 받을 `•••` 의 템플릿 — 커밋 뒤의 effect 가 준다(아래). */
  const focusMoreOf = useRef<string | null>(null)

  // `•••` 메뉴가 열리면 그 항목에 — 키보드로 연 사람이 곧바로 Enter 를 누를 수 있게
  useEffect(() => {
    if (moreFor !== null) repeatItemRef.current?.focus()
  }, [moreFor])

  // 반복 화면이 열린 동안 목록(과 그 `•••`)은 내려가 있다 — 돌아온 **커밋 뒤에** 다시 선 단추에 준다. 다음 그림(rAF)에 맡기면 무거운 판에서
  // 그림이 커밋보다 먼저 와 단추가 아직 없다(전체 e2e 에서 포커스가 몸으로 빠지고 다음 Esc 가 이 층에 닿지 않았다)
  useEffect(() => {
    const id = focusMoreOf.current
    if (id === null) return
    const button = moreRefs.current.get(id)
    if (button === undefined) return
    focusMoreOf.current = null
    button.focus()
  })

  /** 반복 화면 · `•••` 메뉴를 닫고 목록으로 — 그 템플릿의 `•••` 에 포커스를 돌려준다. */
  const backToList = (templateId: string) => {
    focusMoreOf.current = templateId
    setRepeatFor(null)
    setMoreFor(null)
  }

  // 바깥을 누르면 닫는다.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      // 메뉴는 몸으로 내보낸 층이다(10j-3b) — DOM 의 contains 는 포털을 모른다
      if (boxRef.current === null || !containsAcrossLayers(boxRef.current, e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // 열 때 받는다 — 누른 자리에서(effect 안의 동기 setState 는 린트가 막는다 · §3.3-180).
  const toggle = async () => {
    if (open) {
      setOpen(false)
      return
    }
    setOpen(true)
    void loadRepeatLine().catch(() => undefined)
    setTemplates(null)
    setError(null)
    setMoreFor(null)
    setRepeatFor(null)
    focusMoreOf.current = null
    const listed = await panelsApi.listTemplates(workspaceId, dataSourceId)
    if (listed.ok) setTemplates(listed.value)
    else setError(listed.message)
  }

  const pick = (templateId: string | null) => {
    setOpen(false)
    onCreate(templateId)
  }

  const setDefault = async (next: DefaultTemplate | null) => {
    setSaving(true)
    setError(null)
    const saved = await api.updateView(workspaceId, viewId, { defaultTemplateId: next?.id ?? null })
    setSaving(false)
    if (!saved.ok) {
      setError(saved.message)
      return
    }
    onDefaultChange(next)
  }

  return (
    <div
      ref={boxRef}
      className="relative inline-flex items-stretch"
      // Esc 는 목록만 닫는다. 표의 칸 키 처리까지 가지 않게 여기서 멈춘다 — 목록이 열린 채로 표가 선택을 풀면 안 된다.
      // 한 겹씩이다(RP-2): 반복 화면 → `•••` 메뉴 → 목록. 닫은 것을 연 단추로 포커스가 돌아간다.
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        if (repeatFor !== null) {
          backToList(repeatFor.id)
          return
        }
        if (moreFor !== null) {
          backToList(moreFor)
          return
        }
        setOpen(false)
        // ▾ 는 늘 서 있다 — 곧바로 준다(층이 내려가도 포커스는 ▾ 에 남는다)
        toggleRef.current?.focus()
      }}
    >
      <button
        type="button"
        data-testid={props.testId}
        disabled={busy}
        onClick={() => {
          // 목록이 열려 있어도 주 버튼은 주 버튼이다 — 누르면 닫고 만든다.
          setOpen(false)
          onCreate(defaultTemplate?.id ?? null)
        }}
        aria-label={props.ariaLabel}
        className={`${props.canPickTemplate ? 'rounded-l-md' : 'rounded-md'} px-2 py-1 text-neutral-500 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800`}
      >
        {props.label}
      </button>
      {props.canPickTemplate && (
      <button
        ref={toggleRef}
        type="button"
        data-testid={`${props.testId}-menu`}
        aria-label="템플릿 고르기"
        aria-expanded={open}
        disabled={busy}
        onClick={() => void toggle()}
        className="rounded-r-md px-1 text-neutral-400 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
      >
        ▾
      </button>
      )}

      {open && (
        <AnchoredLayer align={props.align === 'right' ? 'end' : 'start'}>
        <div
          data-testid="db-new-menu"
          className="w-72 popover-surface p-1 text-left text-sm font-normal dark:bg-neutral-950"
        >
          {repeatFor !== null ? (
            <TemplateRepeatEditorLazy
              workspaceId={workspaceId}
              templateId={repeatFor.id}
              templateName={repeatFor.title || UNTITLED_TEMPLATE}
              initial={repeatFor.repeat ?? null}
              onDone={(next) => {
                // 저장했으면 그 규칙(멈춤이 풀렸다) · 껐으면 null — 목록을 다시 받지 않고 그 줄만 고친다
                if (next !== undefined) setTemplates((current) => current?.map((t) => (t.id === repeatFor.id ? { ...t, repeat: next } : t)) ?? null)
                backToList(repeatFor.id)
              }}
            />
          ) : (
          <>
          <button
            type="button"
            data-testid="db-new-blank"
            onClick={() => pick(null)}
            className="flex w-full items-center rounded px-2 py-1.5 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            빈 항목
            {defaultTemplate === null && <span className="ml-auto text-xs text-neutral-400">기본</span>}
          </button>

          {templates === null && !error && <p className="px-2 py-1.5 text-neutral-400">불러오는 중…</p>}

          {templates !== null && templates.length === 0 && (
            <p className="px-2 py-1.5 text-xs text-neutral-400" data-testid="db-new-no-templates">
              템플릿이 없습니다. 도구줄의 &ldquo;템플릿&rdquo;에서 만들 수 있습니다.
            </p>
          )}

          {templates !== null && templates.length > 0 && (
            <ul className="mt-1 flex flex-col border-t border-neutral-100 pt-1 dark:border-neutral-900">
              {templates.map((t) => {
                const isDefault = defaultTemplate?.id === t.id
                const name = t.title || UNTITLED_TEMPLATE
                return (
                  <li key={t.id} className="rounded hover:bg-neutral-50 dark:hover:bg-neutral-900">
                    <div className="flex items-center gap-1">
                    <button
                      type="button"
                      data-testid="db-new-template"
                      data-template-id={t.id}
                      onClick={() => pick(t.id)}
                      className="min-w-0 flex-1 px-2 py-1.5 text-left"
                    >
                      <span className="block truncate">
                        <PageIconView icon={t.icon} fallback className="mr-1.5 align-[-0.125em]" />
                        {name}
                      </span>
                      {t.repeat != null && <TemplateRepeatLine repeat={t.repeat} />}
                    </button>
                    {isDefault ? (
                      <span className="flex-none px-1.5 text-xs text-blue-700 dark:text-blue-300" data-testid="db-new-default-badge">
                        기본
                      </span>
                    ) : null}
                    {canSetDefault && (
                      <button
                        type="button"
                        data-testid={isDefault ? 'db-new-unset-default' : 'db-new-set-default'}
                        data-template-id={t.id}
                        disabled={saving}
                        onClick={() => void setDefault(isDefault ? null : { id: t.id, title: t.title })}
                        className="flex-none rounded px-1.5 py-1 text-xs text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-40 dark:hover:bg-neutral-800"
                        aria-label={isDefault ? `${name}을(를) 이 뷰의 기본에서 해제` : `${name}을(를) 이 뷰의 기본으로`}
                      >
                        {isDefault ? '해제' : '기본으로'}
                      </button>
                    )}
                    {props.canSetRepeat === true && (
                      <button
                        type="button"
                        ref={(el) => {
                          if (el === null) moreRefs.current.delete(t.id)
                          else moreRefs.current.set(t.id, el)
                        }}
                        data-testid="db-new-template-more"
                        data-template-id={t.id}
                        aria-label={`${name} 더 보기`}
                        aria-haspopup="menu"
                        aria-expanded={moreFor === t.id}
                        onClick={() => setMoreFor(moreFor === t.id ? null : t.id)}
                        className="flex-none rounded px-1.5 py-1 text-xs text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                      >
                        •••
                      </button>
                    )}
                    </div>
                    {moreFor === t.id && (
                      <div
                        role="menu"
                        aria-label={`${name} 메뉴`}
                        data-testid="db-new-template-actions"
                        className="mx-2 mb-1 rounded border border-neutral-200 p-0.5 dark:border-neutral-800"
                      >
                        <button
                          ref={repeatItemRef}
                          type="button"
                          role="menuitem"
                          data-testid="db-new-template-repeat-open"
                          data-template-id={t.id}
                          onClick={() => {
                            setMoreFor(null)
                            setRepeatFor(t)
                          }}
                          className="flex w-full items-center rounded px-2 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          <span aria-hidden="true" className="mr-1.5">
                            🔁
                          </span>
                          반복…
                        </button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {error && (
            <p role="alert" data-testid="db-new-error" className="px-2 py-1 text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          </>
          )}
        </div>
        </AnchoredLayer>
      )}
    </div>
  )
}
