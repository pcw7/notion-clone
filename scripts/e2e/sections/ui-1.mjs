export default async function run(e2e) {
  const { apiUrl, authed, BASE, check, clickSelector, evaluate, sectionIf, sectionThrew, send, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('좁은 화면의 메뉴 · 가져오기 창 (UI-1)')) { try {
    // 정본 [보강 UI-1]. 375px 에서 "···" 카드와 그 안의 패널(내보내기 w-72 · 업데이트 w-80)이 화면 안에 선다 · 1280px 에서는 카드가 단추 아래 오른쪽 맞춤 그대로.
    // 가져오기 창은 문서 맨 위(body 아래)에 그려져 데이터베이스 화면에서도 가운데 점이 창 안이다 · Esc 로 닫히고 포커스는 단추로 돌아온다.
    const stamp = Date.now().toString(36)
    const page = (await (await fetch(`${apiUrl}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `좁은 메뉴 ${stamp}` }) })).json()).page.id
    const db = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `좁은 가져오기 ${stamp}` }) })).json()).database?.id
    const LIST = '[data-testid="page-menu-list"]'
    const pressEscape = async () => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    }
    const inside = (sel) => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? { left: Math.round(r.left), right: Math.round(r.right), w: window.innerWidth } : null })()`)
    const fits = (r) => r !== null && r.left >= 0 && r.right <= r.w
    const openMenuAt = async (width) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-testid="page-menu"]') && !!document.querySelector('${LIST}')`, 15000)
      await waitHydrated('[data-testid="page-menu"]')
      await clickSelector('[data-testid="page-menu"]')
      return waitFor(`!document.querySelector('${LIST}').hidden`, 3000)
    }
    try {
      const shapes = {}
      for (const width of [375, 768, 1280]) {
        const opened = await openMenuAt(width)
        const card = await inside(LIST)
        const panels = []
        for (const open of ['export-button', 'page-updates-open']) {
          await clickSelector(`[data-testid="${open}"]`)
          const panelSel = open === 'export-button' ? '[data-testid="export-panel"]' : '[data-testid="page-updates"]'
          await waitFor(`!!document.querySelector('${panelSel}')`, 10000)
          panels.push({ open, ...(await inside(panelSel)) })
          await pressEscape()
          await waitFor(`!document.querySelector('${panelSel}')`, 3000)
          // Esc 는 목록까지 닫는다(`closeAll`). 패널이 사라진 직후에는 "쥔 상태"(`data-holding`)가 아직 풀리지 않아 목록이 hidden 이 아닌데
          // 항목은 invisible 이다 — 그 순간을 "열려 있다" 로 읽고 넘어가면 곧 닫힌 목록의 단추를 누른다(UI-1 이 전체 판에서 두 번 떨어진 까닭).
          // 그래서 닫힐 때까지 기다렸다가 다시 연다
          await waitFor(`document.querySelector('${LIST}').hidden`, 3000)
          await clickSelector('[data-testid="page-menu"]')
          await waitFor(`!document.querySelector('${LIST}').hidden && !document.querySelector('${LIST}').hasAttribute('data-holding')`, 3000)
        }
        shapes[width] = { opened, card, panels }
      }
      check('★ 375px — "···" 카드와 그 안의 패널(내보내기 · 업데이트)이 화면 안에 선다(왼쪽 0 이상 · 오른쪽 폭 이하)',
        shapes[375].opened && fits(shapes[375].card) && shapes[375].panels.every(fits), JSON.stringify(shapes[375]))
      check('768px 도 화면 안에 선다', fits(shapes[768].card) && shapes[768].panels.every(fits), JSON.stringify(shapes[768]))

      await openMenuAt(1280)
      const wide = await evaluate(`(() => {
          const b = document.querySelector('[data-testid="page-menu"]').getBoundingClientRect()
          const c = document.querySelector('${LIST}').getBoundingClientRect()
          return { btnRight: Math.round(b.right), cardRight: Math.round(c.right), gap: Math.round(c.top - b.bottom), pos: getComputedStyle(document.querySelector('${LIST}')).position, width: Math.round(c.width) }
        })()`)
      check('★ 1280px — 카드는 단추 아래 오른쪽 맞춤 그대로(absolute · 폭 256)',
        wide.pos === 'absolute' && wide.cardRight === wide.btnRight && wide.gap >= 0 && wide.gap <= 8 && wide.width === 256, JSON.stringify(wide))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }

    // 가져오기 창 — 데이터베이스 화면(도구줄이 있다) · 1280px
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    try {
      const DIALOG = '[data-testid="import-dialog"]'
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db}` })
      await waitFor(`!!document.querySelector('[data-testid="sidebar-import"]') && document.querySelectorAll('th[data-property-id]').length >= 1`, 15000)
      await waitHydrated('[data-testid="sidebar-import"]')
      for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('${DIALOG}')`)); i += 1) {
        await clickSelector('[data-testid="sidebar-import"]')
        await waitFor(`!!document.querySelector('${DIALOG}')`, 1500)
      }
      const hit = await evaluate(`(() => {
          const d = document.querySelector('${DIALOG}'); if (!d) return null
          const r = d.getBoundingClientRect()
          const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          return { onDialog: !!el && d.contains(el), underBody: d.closest('[data-testid="sidebar-import"]') === null && d.parentElement?.parentElement === document.body, focusIn: d.contains(document.activeElement) }
        })()`)
      check('★ 가져오기 창 — 데이터베이스 화면에서 가운데 점이 창 안 · 문서 맨 위(body 아래)에 그려진다 · 포커스가 창 안으로', !!hit && hit.onDialog && hit.underBody && hit.focusIn, JSON.stringify(hit))
      await pressEscape()
      const closed = await waitFor(`!document.querySelector('${DIALOG}')`, 3000)
      const focusBack = await evaluate(`document.activeElement?.getAttribute('data-testid') ?? null`)
      check('★ Esc 로 닫히고 포커스가 "가져오기" 단추로 돌아온다', closed && focusBack === 'sidebar-import', String(focusBack))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
