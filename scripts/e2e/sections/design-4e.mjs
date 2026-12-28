export default async function run(e2e) {
  const {
    authed, BASE, check, evaluate, makePage, move, pagesUrl, rect, sectionIf, sectionThrew, send, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('디자인 — 페이지 머리 (디자인-4e)')) { try {
    // 페이지 머리가 노션 실측과 같다 — 아이콘이 있으면 상단 바 아래 96px · 78px · 제목까지 12px, 없으면 제목 위 84px. "아이콘 추가" 를 보여도
    // 제목은 움직이지 않는다(그 자리 안에 겹쳐 선다).
    const stamp = Date.now().toString(36)
    const withIcon = await makePage(`머리 아이콘 ${stamp}`)
    const bare = await makePage(`머리 없음 ${stamp}`)
    await fetch(`${pagesUrl}/${withIcon}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ icon: { type: 'emoji', emoji: '🌱' } }) })
    const TITLE = '[aria-label="페이지 제목"]'
    const measure = () => evaluate(`(() => {
        const bar = document.querySelector('[data-testid="page-topbar"]').getBoundingClientRect()
        const title = document.querySelector('${TITLE}').getBoundingClientRect()
        const icon = document.querySelector('[data-testid="page-icon"]')?.getBoundingClientRect() ?? null
        return {
          titleFromBar: Math.round(title.top - bar.bottom),
          icon: icon && [Math.round(icon.top - bar.bottom), Math.round(icon.height), Math.round(title.top - icon.bottom)].join(' '),
        }
      })()`)
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${withIcon}` })
      await waitFor(`!!document.querySelector('[data-testid="page-icon"]') && !!document.querySelector('${TITLE}')`, 15000)
      const a = await measure()
      check('★ 아이콘이 있는 페이지 — 상단 바 아래 96px · 아이콘 78px · 제목까지 12px', a.icon === '96 78 12', JSON.stringify(a))

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${bare}` })
      await waitFor(`!!document.querySelector('[data-testid="page-icon-add"]') && !!document.querySelector('${TITLE}')`, 15000)
      await waitHydrated('[data-testid="page-icon-add"]')
      const b = await measure()
      const t = await rect(TITLE)
      await move(t.x + 20, t.y + t.h / 2)
      const shown = await waitFor(`getComputedStyle(document.querySelector('[data-testid="page-icon-add"]')).opacity === '1'`, 2000)
      const c = await measure()
      check('★ 아이콘이 없는 페이지 — 제목 위 84px · "아이콘 추가" 를 보여도 제목이 움직이지 않는다',
        b.icon === null && Math.abs(b.titleFromBar - 84) <= 1 && shown && c.titleFromBar === b.titleFromBar, JSON.stringify({ b, shown, c }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
