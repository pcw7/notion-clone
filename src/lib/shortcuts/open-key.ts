/**
 * "키보드 단축키" 도움말을 여는 키의 판정 (KS-1 · F-12-01 · 순수)
 *
 * 레지스트리의 `open-shortcuts`(`Mod-Shift-/`)와 같은 키다 — 일치는 `registry.test.ts` 가 막는다. 첫 JS 에 드는 것은 이 판정뿐이라
 * 레지스트리 표를 끌어오지 않는다(패널과 표는 지연 로드).
 *
 * 한글 조합 중(`isComposing` · keyCode 229)에는 듣지 않는다. 미국 배열에서 Shift+/ 의 `key` 는 `?` 이고 다른 배열에서는 다르므로 `code` 를 먼저 본다.
 */
export type OpenShortcutsEvent = {
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly key: string
  readonly code: string
  readonly isComposing?: boolean
  readonly keyCode?: number
  readonly defaultPrevented?: boolean
}

export function isOpenShortcutsEvent(e: OpenShortcutsEvent): boolean {
  if (e.isComposing === true || e.keyCode === 229 || e.defaultPrevented === true) return false
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return false
  return e.code === 'Slash' || e.key === '/' || e.key === '?'
}
