/**
 * 주소의 해시만 그 블록으로 바꾼다 — 뒤로 가기에 쌓이지 않고 `hashchange` 도 나지 않는다.
 *
 * ⚠ 상태 자리에 `window.history.state` 를 넘기지 않는다. Next 의 라우터는 그 안의 `__NA` 를 보고 자기가 부른 것으로 여겨 새 주소를 받아 적지
 * 않는다 — 그러면 다음에 화면을 새로 받을 때(`router.refresh()` · 이름 · 잠금 · 남의 변경) 해시 없는 옛 주소로 되쓴다(FX-28). `null` 이면 라우터가
 * 자기 상태를 옮겨 담고 새 주소를 받아 적는다(Next 문서의 `replaceState` 쓰임새).
 */
export function replaceHash(blockId: string): void {
  window.history.replaceState(null, '', `#${blockId}`)
}
