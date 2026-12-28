import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const { authed, BASE, check, evaluate, pagesUrl, saveBody, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('디자인 — 사이드바 (디자인-3)')) { try {
    // 사이드바가 노션 앱 실측과 같다 — 바탕 rgb(249, 248, 247) · 줄 30px · 글자 14px rgb(95, 94, 89) · 아이콘 20px 단색 rgb(142, 139, 134) ·
    // 섹션 머리 12px · 본문이 스크롤해도 사이드바는 화면에 남는다(데스크톱).
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const stamp = Date.now().toString(36)
    const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `사이드바 ${stamp}` }) })).json()).page.id
    const blocks = Array.from({ length: 40 }, (_, i) => ({ id: randomUUID(), type: 'paragraph', title: [textRun(`줄 ${i + 1}`)], properties: {}, format: {}, children: [] }))
    await saveBody(page, { blocks })
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-testid="sidebar-home"]') && !!document.querySelector('[data-block-id="${blocks.at(-1).id}"]')`, 15000)
      const look = await evaluate(`(() => {
          const home = document.querySelector('[data-testid="sidebar-home"]')
          const nav = home.closest('nav')
          const icon = home.querySelector('svg')
          const head = [...nav.querySelectorAll('h2, div, span')].find((e) => e.childElementCount === 0 && e.textContent.trim() === '최근')
          const hc = head ? getComputedStyle(head) : null
          const c = getComputedStyle(home)
          return {
            bg: getComputedStyle(nav).backgroundColor,
            row: [Math.round(home.getBoundingClientRect().height), c.fontSize, c.color].join(' '),
            icon: icon ? [Math.round(icon.getBoundingClientRect().width), getComputedStyle(icon).color].join(' ') : null,
            head: hc ? [hc.fontSize, hc.fontWeight, hc.color].join(' ') : null,
          }
        })()`)
      check('★ 사이드바 — 바탕 rgb(249, 248, 247) · 줄 30px · 14px rgb(95, 94, 89) · 아이콘 20px 단색 rgb(142, 139, 134) · 섹션 머리 12px 500',
        look.bg === 'rgb(249, 248, 247)' && look.row === '30 14px rgb(95, 94, 89)' && look.icon === '20 rgb(142, 139, 134)'
          && (look.head === null || look.head === '12px 500 rgb(161, 158, 153)'), JSON.stringify(look))
      await evaluate(`document.querySelector('[data-block-id="${blocks.at(-1).id}"]').scrollIntoView({ block: 'end' })`)
      const stays = await waitFor(`window.scrollY > 300 && Math.round(document.querySelector('[data-testid="sidebar-home"]').closest('nav').getBoundingClientRect().top) === 0`, 3000)
      check('★ 본문을 끝까지 내려도 사이드바는 화면에 남는다', stays, String(await evaluate(`Math.round(document.querySelector('[data-testid="sidebar-home"]').closest('nav').getBoundingClientRect().top)`)))

      // 즐겨찾기가 많아도 트리의 줄을 누를 수 있다 — 즐겨찾기 · 트리 · 최근 · 휴지통이 한 스크롤 영역이다. 트리만 스크롤하던 때는 화면에 고정된
      // 사이드바에서 즐겨찾기가 길면 트리 영역이 0 에 가깝게 눌려, 누른 자리에 다른 줄이 있었다(전체 판이 찾았다).
      const favs = []
      for (let i = 0; i < 24; i += 1) favs.push((await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `즐겨 ${stamp} ${i}` }) })).json()).page.id)
      for (const id of favs) await fetch(`${pagesUrl}/${id}/favorite`, { method: 'POST', headers: authed })
      try {
        await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 640, deviceScaleFactor: 1, mobile: false })
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
        const link = `nav[aria-label="페이지 트리"] section:not([aria-label="즐겨찾기"]):not([aria-label="최근"]) a[href="/w/${workspaceId}/${page}"]`
        const shown = await waitFor(`!!document.querySelector('${link}') && document.querySelectorAll('section[aria-label="즐겨찾기"] li').length >= 24`, 15000)
        const reach = shown ? await evaluate(`(() => {
            const a = document.querySelector('${link}')
            a.scrollIntoView({ block: 'center' })
            const r = a.getBoundingClientRect()
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
            const scroll = document.querySelector('[data-testid="sidebar-scroll"]')
            return {
              hit: hit?.closest('a') === a,
              inScroll: !!scroll && scroll.contains(a) && !!scroll.querySelector('section[aria-label="즐겨찾기"]') && !!scroll.querySelector('section[aria-label="최근"]'),
              scrollH: scroll ? scroll.clientHeight : null,
            }
          })()`) : null
        check('★ 즐겨찾기가 24개라도 트리의 줄을 누를 수 있다 — 즐겨찾기 · 트리 · 최근이 한 스크롤 영역',
          reach?.hit === true && reach.inScroll === true, JSON.stringify({ shown, reach }))
      } finally {
        for (const id of favs) await fetch(`${pagesUrl}/${id}/favorite`, { method: 'DELETE', headers: authed })
      }
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
