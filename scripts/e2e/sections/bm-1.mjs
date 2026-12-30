import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, evaluate, fulfillPaused, key, MOD, move, pagesUrl, pausedCount, readBody, releasePaused, saveBody, sectionIf, sectionThrew, send, snap, textRun,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('블록 메뉴의 하위 메뉴 (BM-1 · F-01-08)')) { try {
    // 하위 메뉴가 메뉴의 스크롤 상자에 잘리지 않고 화면 안에 선다 — 마우스로 바로 누른다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now()
    const pageId = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `하위 메뉴 BM-1 ${stamp}` }) })).json()).page.id
    const ids = Array.from({ length: 40 }, () => randomUUID())
    await saveBody(pageId, { blocks: ids.map((id, i) => ({ id, type: 'paragraph', title: [textRun(`문단 ${i + 1}`)], properties: {}, format: {}, children: [] })) })
    const MENU = '[role="menu"][aria-label="블록 메뉴"]'
    const SUB = `${MENU} .blk-submenu`
    const centerOf = (scope, label) => evaluate(`(() => {
        const e = [...document.querySelectorAll('${scope}')].find((x) => x.textContent.replace(/[✓▸]/g, '').replace(/^가(?=.)/, '').trim().startsWith(${JSON.stringify(label)}))
        if (!e) return null
        e.scrollIntoView({ block: 'nearest' })
        const r = e.getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      })()`)
    const TOP_ITEM = `${MENU} > .blk-menu-row > .blk-menu-item`
    /** 블록을 고르고(Mod+/) "색"의 하위 메뉴를 마우스로 연다. */
    const openColors = async (id) => {
      await evaluate(`(() => { const c = document.querySelector('.blk-editor [data-block-id="${id}"]'); c.scrollIntoView({ block: 'center' }) })()`)
      const at = await evaluate(`(() => { const r = document.querySelector('.blk-editor [data-block-id="${id}"] .blk').getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 } })()`)
      await move(at.x, at.y)
      await click(at.x, at.y)
      // 편집기가 커서 자리를 받아들일 틈 — 바로 단축키를 보내면 앞의 자리(첫 문단)에 메뉴가 열린다
      await sleep(80)
      await key('End')
      await sleep(80)
      await key('/', MOD)
      if (!(await waitFor(`!!document.querySelector('${MENU}')?.contains(document.activeElement) && !!document.querySelector('.blk-editor .blk-selected')?.closest('[data-block-id="${id}"]')`, 4000))) return false
      const item = await centerOf(TOP_ITEM, '색')
      if (item === null) return false
      await move(item.x, item.y)
      return waitFor(`!!document.querySelector('${SUB}')`, 3000)
    }
    /** 하위 메뉴가 잘리지 않았는가 — 화면 안 · 보이는 항목의 가운데를 찍으면 그 항목 · 메뉴가 옆으로 구르지 않는다. */
    const measure = () => evaluate(`(() => {
        const menu = document.querySelector('${MENU}'), sub = document.querySelector('${SUB}')
        if (!menu || !sub) return null
        const m = menu.getBoundingClientRect(), s = sub.getBoundingClientRect(), row = sub.parentElement.getBoundingClientRect()
        const items = [...sub.querySelectorAll('.blk-menu-item')].filter((e) => { const r = e.getBoundingClientRect(); return r.top >= s.top && r.bottom <= s.bottom })
        const hit = items.filter((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }).length
        return { sideways: menu.scrollWidth > menu.clientWidth || menu.scrollLeft !== 0, inside: s.top >= 0 && s.left >= 0 && s.right <= innerWidth && s.bottom <= innerHeight,
          items: items.length, hit, right: s.left >= m.right, drift: Math.round(s.top - row.top) }
      })()`)
    const whole = (m) => m !== null && !m.sideways && m.inside && m.items > 3 && m.hit === m.items
    const colorOf = async (id) => (await readBody(pageId)).doc.blocks.find((b) => b.id === id)?.format?.block_color ?? null
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length >= 40`, 15000)
      await waitHydrated('[aria-label="페이지 제목"]')

      check('전제 — "색"에 올리면 하위 메뉴가 선다', await openColors(ids[2]))
      const first = await measure()
      check('★ 하위 메뉴가 잘리지 않는다 — 메뉴의 오른쪽 · 화면 안 · 메뉴가 옆으로 구르지 않는다', whole(first) && first.right && Math.abs(first.drift) <= 5, JSON.stringify(first))
      await snap('bm1-color.png')
      const gray = await centerOf(`${SUB} .blk-menu-item`, '회색')
      await move(gray.x, gray.y)
      await click(gray.x, gray.y)
      await waitFor(`!document.querySelector('${MENU}')`, 3000)
      let saved = null
      for (let i = 0; i < 50 && saved === null; i += 1) {
        saved = await colorOf(ids[2])
        if (saved === null) await sleep(200)
      }
      check('★ 마우스로 바로 고른다 — 색이 저장된다', saved === 'gray', String(saved))

      // 메뉴 맨 아래의 "마지막 편집" 은 연 뒤에 온다 — 이름이 길어도 메뉴가 넓어지지 않는다(FX-36 · 넓어지면 먼저 선 하위 메뉴와 겹친다)
      let held = null, late = null
      await send('Fetch.enable', { patterns: [{ urlPattern: '*/edit-info?block=*', requestStage: 'Request' }] })
      try {
        const opened = await openColors(ids[4])
        for (let i = 0; i < 60 && pausedCount() === 0; i += 1) await sleep(50)
        held = { opened, paused: pausedCount(), at: await measure(), foot: await evaluate(`!!document.querySelector('${MENU} .blk-menu-foot')`) }
        await fulfillPaused(200, { edited: { label: '아주 긴 이름을 가진 사람 kim.minjun.longname@example.com', stamp: '방금', absolute: '2026년 1월 2일 오후 3:04' } })
        await waitFor(`!!document.querySelector('${MENU} .blk-menu-foot')`, 5000)
        late = { at: await measure(), foot: await evaluate(`(() => { const f = document.querySelector('${MENU} .blk-menu-foot'), m = document.querySelector('${MENU}'), name = f?.querySelector('span'); return f && {
          whole: f.textContent, title: f.title, cut: name.scrollWidth > name.clientWidth, inside: f.getBoundingClientRect().right <= m.getBoundingClientRect().right, stamp: f.scrollWidth <= f.clientWidth, line: f.getBoundingClientRect().height <= 32 } })()`) }
      } finally {
        await send('Fetch.disable').catch(() => undefined)
        await releasePaused()
      }
      check('★ 늦게 온 "마지막 편집" 의 긴 이름이 메뉴를 넓히지 않는다 — 이름만 줄고 시각은 남는다 · 하위 메뉴는 그대로 오른쪽',
        held.opened && held.paused > 0 && !held.foot && whole(held.at) && held.at.right && whole(late.at) && late.at.right
          && late.foot?.cut && late.foot.stamp && late.foot.inside && late.foot.line && late.foot.whole.endsWith(' · 방금') && late.foot.title.includes('kim.minjun.longname@example.com') && late.foot.title.includes('2026년'),
        JSON.stringify({ held, late }))
      await snap('bm1-foot.png')
      await key('Escape')
      await key('Escape')
      await waitFor(`!document.querySelector('${MENU}')`, 3000)

      check('전제 — 다른 문단에서 다시', await openColors(ids[20]))
      await evaluate(`(() => { const e = document.querySelector('.blk-editor'); let p = e; while (p && !(p.scrollHeight > p.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement; (p ?? document.scrollingElement).scrollBy(0, 60) })()`)
      await sleep(200)
      const scrolled = await measure()
      check('★ 하위 메뉴를 연 채 페이지를 굴려도 그 항목 옆에 남는다', whole(scrolled) && Math.abs(scrolled.drift) <= 5, JSON.stringify(scrolled))
      await key('Escape')
      await key('Escape')
      await waitFor(`!document.querySelector('${MENU}')`, 3000)

      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await sleep(300)
      check('전제 — 폭 390 에서', await openColors(ids[8]))
      const narrow = await measure()
      check('★ 폭 390 — 양옆에 자리가 없어도 화면 안에 선다', whole(narrow), JSON.stringify(narrow))
      await snap('bm1-390.png')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await fetch(`${pagesUrl}/${pageId}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
