export default async function run(e2e) {
  const { api, BASE, check, evaluate, para, saveBody, sectionIf, sectionThrew, send, snap, waitFor, waitStill, workspaceId } = e2e

  if (sectionIf('좁은 화면 — 메뉴 단추가 글자를 가리지 않는다 (FX-31 · F-12-12)')) { try {
    // 좁은 화면에서 왼쪽 위에 떠 있는 사이드바 단추(☰)는 문서 위에 떠 있다 — 화면마다 그 자리를 비워 둔다. 페이지 상단 바가 비우지 않아 경로의
    // 첫 글자와 "코멘트" 의 윗부분이 가려졌다. 화면마다 맨 위에서 단추의 네모와 겹치는 글자 · 누를 것이 하나도 없는지 잰다.
    const stamp = Date.now()
    const parent = (await api('POST', '/pages', { title: `긴 이름의 상위 페이지 ${stamp}` })).body.page.id
    const page = (await api('POST', '/pages', { title: `가려지는가 ${stamp}`, parentPageId: parent })).body.page.id
    await saveBody(page, { blocks: [para('본문 첫 줄')] })
    const locked = (await api('POST', '/pages', { title: `잠긴 페이지 ${stamp}` })).body.page.id
    await api('PUT', `/pages/${locked}/lock`)
    const db = (await api('POST', '/databases', { name: `가림 표 ${stamp}` })).body.database
    const row = (await api('POST', `/views/${db.defaultViewId}/rows`, {})).body.row.id
    const template = (await api('POST', `/data-sources/${db.dataSourceId}/templates`, { title: `가림 양식 ${stamp}` })).body.template.id
    const team = (await api('POST', '/teamspaces', { name: `가림 팀 ${stamp}` })).body.teamspace.id

    const TOGGLE = '[data-testid="sidebar-drawer-toggle"]'
    /** 단추의 네모와 겹치는 것 — 보이는 글자(줄마다) · 단추 · 링크 · 입력. 서랍 · 단추 자신은 뺀다. */
    const covered = () => evaluate(`(() => {
      const button = document.querySelector('${TOGGLE}'), t = button.getBoundingClientRect()
      const hits = (r) => r.width > 1 && r.height > 1 && r.left < t.right - 1 && r.right > t.left + 1 && r.top < t.bottom - 1 && r.bottom > t.top + 1
      const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !button.contains(el) && el.closest('.sr-only, [aria-hidden="true"]') === null
      const found = []
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.data.trim() === '' || !shown(n.parentElement)) continue
        const range = document.createRange(); range.selectNodeContents(n)
        if ([...range.getClientRects()].some(hits)) found.push('글 ' + n.data.trim().slice(0, 20))
      }
      for (const el of document.querySelectorAll('button, a[href], input, textarea, [role="button"]')) if (shown(el) && hits(el.getBoundingClientRect())) found.push(el.tagName + ' ' + (el.getAttribute('aria-label') ?? el.textContent.trim()).slice(0, 20))
      return found
    })()`)

    const screens = [
      ['홈', `/w/${workspaceId}`, 'h1, h2'],
      ['하위 페이지', `/w/${workspaceId}/${page}`, '.blk-editor'],
      ['최상위 페이지', `/w/${workspaceId}/${parent}`, '.blk-editor'],
      ['잠긴 페이지', `/w/${workspaceId}/${locked}`, '.blk-editor'],
      ['행 페이지', `/w/${workspaceId}/${row}`, '.blk-editor'],
      ['데이터베이스', `/w/${workspaceId}/db/${db.id}`, '[data-testid="db-table"], table'],
      ['템플릿', `/w/${workspaceId}/db/${db.id}/templates/${template}`, '.blk-editor'],
      ['인박스', `/w/${workspaceId}/inbox`, 'h1'],
      ['라이브러리', `/w/${workspaceId}/library`, '[data-testid="library-tab"]'],
      ['설정', `/w/${workspaceId}/settings`, '[data-testid="settings-title"]'],
      ['Teamspace 둘러보기', `/w/${workspaceId}/teamspaces`, 'h1'],
      ['teamspace', `/w/${workspaceId}/teamspaces/${team}`, '[data-testid="teamspace-page"]'],
      ['AI', `/w/${workspaceId}/ai`, 'textarea'],
    ]
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      for (const [name, path, ready] of screens) {
        await send('Page.navigate', { url: `${BASE}${path}` })
        const drawn = await waitFor(`document.readyState === 'complete' && !!document.querySelector('${ready}') && !!document.querySelector('${TOGGLE}')`, 20000)
        if (drawn) await waitStill(ready)
        const list = drawn ? await covered() : ['그려지지 않았다']
        check(`★ 단추 밑에 가려진 것이 없다 — ${name}`, list.length === 0, JSON.stringify(list))
        if (name === '하위 페이지' || name === '데이터베이스' || name === '템플릿') await snap(`fx31-${name.replaceAll(' ', '-')}.png`)
      }
      // 비운 자리가 넓은 화면까지 남지 않는다
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`document.readyState === 'complete' && !!document.querySelector('[data-testid="page-topbar"]')`, 15000)
      const pad = await evaluate(`getComputedStyle(document.querySelector('[data-testid="page-topbar"]')).paddingLeft`)
      check('넓은 화면의 상단 바는 그대로다', pad === '12px', pad)
    } finally {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
