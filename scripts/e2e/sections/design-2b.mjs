export default async function run(e2e) {
  const { authed, BASE, check, clickSelector, evaluate, key, sectionIf, sectionThrew, send, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('디자인 — 페이지 메뉴 "···" (디자인-2b)')) { try {
    // 상단 바에는 코멘트 · 공유 · 즐겨찾기 · "···" 만 · 나머지(잠그기 · 옮기기 · 복제 · 버전 기록 · 업데이트 · 내보내기 · 휴지통으로 이동)는
    // "···" 메뉴 안(노션 앱 실측: 폭 256 · 둥글기 10 · 줄 28). 줄을 누르면 목록 대신 그 패널이 카드 자리에 · Esc 면 닫고 포커스는 "···".
    const stamp = Date.now().toString(36)
    const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `메뉴 ${stamp}` }) })).json()).page.id
    const LIST = '[data-testid="page-menu-list"]'
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`!!document.querySelector('[data-testid="page-menu"]') && !!document.querySelector('${LIST}')`, 15000)
    await waitHydrated('[data-testid="page-menu"]')
    const bar = await evaluate(`(() => {
        const bar = document.querySelector('[data-testid="page-topbar"]')
        const visible = [...bar.querySelectorAll('button')].filter((b) => !b.closest('${LIST}')).map((b) => b.getAttribute('data-testid') || b.textContent.trim())
        return { visible, closedHidden: document.querySelector('${LIST}').hidden }
      })()`)
    check('★ 상단 바에는 코멘트 · 공유 · 즐겨찾기 · "···" 만 — 이동 · 기록 · 내보내기 · 복제 · 삭제는 닫힌 메뉴 안',
      bar.closedHidden && bar.visible.includes('page-menu') && !bar.visible.some((v) => ['move-open', 'page-history-open', 'export-button', 'page-duplicate', 'page-delete', 'page-updates-open'].includes(v)),
      JSON.stringify(bar))

    await clickSelector('[data-testid="page-menu"]')
    const opened = await waitFor(`!document.querySelector('${LIST}').hidden`, 3000)
    const card = await evaluate(`(() => {
        const c = document.querySelector('${LIST}'); const cs = getComputedStyle(c); const r = c.getBoundingClientRect()
        // 맨 위의 서체 칸(PL-1)은 줄이 아니라 칸이다(노션도 "Ag" 큰 칸) — 줄 높이는 그 밖의 단추로 본다
        const rows = [...c.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height > 0 && !b.matches('[data-testid="page-font"]'))
        return { width: Math.round(r.width), radius: cs.borderRadius, shadow: cs.boxShadow !== 'none', rowHeights: [...new Set(rows.map((b) => Math.round(b.getBoundingClientRect().height)))], labels: rows.map((b) => b.textContent.trim()) }
      })()`)
    check('★ "···" 을 누르면 메뉴 — 폭 256 · 둥글기 10px · 그림자 · 줄 높이 28 · 옮기기 · 복제 · 버전 기록 · 업데이트 및 분석 · 내보내기 · 휴지통으로 이동',
      opened && card.width === 256 && card.radius === '10px' && card.shadow && JSON.stringify(card.rowHeights) === '[28]'
        && ['옮기기', '복제', '버전 기록', '업데이트 및 분석', '내보내기', '휴지통으로 이동'].every((l) => card.labels.includes(l)), JSON.stringify(card))

    await clickSelector('[data-testid="move-open"]')
    const swapped = await waitFor(`(() => {
        const list = document.querySelector('${LIST}'); const picker = document.querySelector('[data-testid="move-picker"]')
        if (!picker || list.hidden) return false
        const row = document.querySelector('[data-testid="move-open"]')
        return list.hasAttribute('data-holding') && getComputedStyle(row).visibility === 'hidden' && getComputedStyle(picker).visibility === 'visible' && picker.getBoundingClientRect().height > 0
      })()`, 3000)
    check('★ 줄(옮기기)을 누르면 목록 대신 그 패널이 메뉴 자리에 — 줄은 감춰지고 고르개가 보인다', swapped,
      JSON.stringify(await evaluate(`({ holding: document.querySelector('${LIST}').getAttribute('data-holding'), picker: !!document.querySelector('[data-testid="move-picker"]') })`)))

    await key('Escape')
    const closed = await waitFor(`document.querySelector('${LIST}').hidden && !document.querySelector('[data-testid="move-picker"]') && document.activeElement?.getAttribute('data-testid') === 'page-menu'`, 3000)
    check('Esc 면 패널 · 메뉴가 닫히고 포커스는 "···" 단추로', closed, String(await evaluate(`document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName`)))
  } catch (thrown) { await sectionThrew(thrown) } }
}
