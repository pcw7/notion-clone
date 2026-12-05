/**
 * 지금 기기가 맥(⌘ · ⇧ · ⌥)인가 — 단축키를 글로 적을 때만 쓴다 (KS-1 · F-12-01)
 *
 * 판정은 여기 하나다. 편집기의 바인딩은 `Mod-` 와 `metaKey || ctrlKey` 가 알아서 하므로 이 함수를 쓰지 않는다 — 표시 전용.
 * 서버 렌더에서는 `false`(Ctrl). 화면이 맥이면 수화 뒤 열릴 때 읽으므로 어긋나는 첫 그림이 없다(도움말 · 팔레트는 열린 뒤에 그린다).
 */
export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  const hinted = (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform
  const platform = typeof hinted === 'string' && hinted !== '' ? hinted : navigator.platform
  return /mac|iphone|ipad/i.test(platform)
}
