/**
 * 버튼이 여는 것 — 실행의 답을 받은 뒤 한 번 (BO-1 · F-08-07)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BO-1]
 *
 * 버튼 속성의 칸(`button-press.ts`)과 버튼 블록(`body-editor-deps.ts`)이 **이 함수 하나**를 쓴다. 서버는 "무엇을 열지"만 준다(`steps[].open`) —
 * 실패해 되돌아간 실행 · 같은 키의 두 번째 답(`duplicate`)은 열지 않는다.
 *
 *   - 페이지 — 같은 탭에서 옮긴다(`push` — 평소의 화면 옮기기와 같은 길).
 *   - 주소 — 새 탭. 답을 기다린 뒤라 브라우저가 막을 수 있다 — 막히면 그 주소를 돌려준다(부르는 쪽이 링크로 보인다). `noopener` 를 `window.open` 에
 *     주면 성공해도 null 이라, 빈 탭을 먼저 열고 `opener` 를 끊은 뒤 보낸다.
 */

type OpenRun = {
  readonly status: string
  readonly duplicate: boolean
  readonly steps: readonly {
    readonly open?: { readonly kind: string; readonly pageId?: string; readonly database?: boolean; readonly url?: string }
  }[]
}

/** 새 탭이 막혔을 때의 결과 글 — 링크(`url`)는 부르는 쪽이 그린다. */
export const OPEN_BLOCKED_TEXT = '새 탭을 열지 못했습니다'

/** 연다. 새 탭이 막혔으면 그 주소, 아니면 null. */
export function openRunTarget(workspaceId: string, run: OpenRun, push: (href: string) => void): string | null {
  if (run.status === 'failed' || run.duplicate) return null
  const open = run.steps.find((step) => step.open !== undefined)?.open
  if (open === undefined) return null
  if (open.kind === 'page' && open.pageId !== undefined) {
    push(`/w/${workspaceId}/${open.database === true ? 'db/' : ''}${open.pageId}`)
    return null
  }
  if (open.kind !== 'url' || open.url === undefined) return null
  const tab = window.open('about:blank', '_blank')
  if (tab === null) return open.url
  tab.opener = null
  tab.location.replace(open.url)
  return null
}
