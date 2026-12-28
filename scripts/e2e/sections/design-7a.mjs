import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { apiUrl, authed, BASE, check, evaluate, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('디자인 — 어두운 테마의 핵심 값 (디자인-7a)')) { try {
    // 어두운 테마가 노션의 색 변수와 같다 — 바탕 #191919 · 글자 #f0efed · 사이드바 #202020 · 사이드바 글자 rgb(188, 186, 182) · 아이콘 #ada9a3 ·
    // 표의 선 rgba(255, 255, 243, 0.082) · 머리 글자 #ada9a3. 테마는 `<html data-theme>` 를 바꿔 CSS 만 본다(저장은 8h 절이 본다).
    const stamp = Date.now().toString(36)
    const created = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `어두운 표 ${stamp}` }) })).json()).database
    await fetch(`${apiUrl}/views/${created.defaultViewId}/rows`, { method: 'POST', headers: authed, body: '{}' })
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${created.id}` })
      await waitFor(`!!document.querySelector('[data-testid="sidebar-home"]') && !!document.querySelector('td[data-cell="0:0"]')`, 15000)
      await evaluate(`(document.documentElement.dataset.theme = 'dark') === 'dark'`)
      await sleep(100)
      const m = await evaluate(`(() => {
          const home = document.querySelector('[data-testid="sidebar-home"]')
          const nav = home.closest('nav')
          const icon = home.querySelector('svg')
          const th = getComputedStyle(document.querySelector('thead th[data-property-id]'))
          const td = getComputedStyle(document.querySelector('td[data-cell="0:0"]'))
          return {
            body: [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color].join(' '),
            sidebar: [getComputedStyle(nav).backgroundColor, getComputedStyle(home).color, icon ? getComputedStyle(icon).color : null].join(' '),
            table: [th.color, th.borderBottomColor, td.borderRightColor].join(' '),
          }
        })()`)
      await evaluate(`(document.documentElement.dataset.theme = 'light') === 'light'`)
      check('★ 어두운 테마 — 바탕 #191919 · 글자 #f0efed · 사이드바 #202020 · 글자 rgb(188, 186, 182) · 아이콘 #ada9a3 · 표의 선 · 머리 글자',
        m.body === 'rgb(25, 25, 25) rgb(240, 239, 237)'
          && m.sidebar === 'rgb(32, 32, 32) rgb(188, 186, 182) rgb(173, 169, 163)'
          && m.table === 'rgb(173, 169, 163) rgba(255, 255, 243, 0.082) rgba(255, 255, 243, 0.082)', JSON.stringify(m))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
