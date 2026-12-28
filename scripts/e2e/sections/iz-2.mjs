import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, click, clickSelector, createUser, devtoolsPort, evaluate, joinAs, key, MOD, move, pagesUrl, rect,
    sectionIf, sectionThrew, send, session, snap, textRun, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('파일 칸 · 커버의 그림 크게 보기 (IZ-2 · F-01-15)')) { try {
    // 표의 파일 칸의 그림 칩을 그냥 누르면(Enter 포함) 그 칸의 그림들을 창에서 넘긴다 · Ctrl 누르기 · 그림 아닌 파일은 지금 그대로 ·
    // 행 페이지 · 행 피크 · 커버의 "크게 보기"(볼 수만 있어도 · 내장 커버에는 없다). 정본 §3.4 [보강 IZ-2].
    // 자기 데이터를 스스로 만든다. E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now().toString(36)
    const api = async (method, path, body) =>
      (await fetch(`${BASE}/api/workspaces/${workspaceId}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json().catch(() => null)
    const page = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `커버 보기 ${stamp}`, privateTop: true }) })).json()).page.id
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`!!document.querySelector('.blk-editor')`, 15000)
    const upload = (name, picture) => evaluate(`(async () => {
        let file
        if (${picture ? 'true' : 'false'}) {
          const c = new OffscreenCanvas(1600, 1000); const g = c.getContext('2d')
          g.fillStyle = '#e8eef7'; g.fillRect(0, 0, 1600, 1000); g.fillStyle = '#c2582f'; g.fillRect(200, 200, 1200, 600)
          g.fillStyle = '#111'; g.font = '96px sans-serif'; g.fillText(${JSON.stringify(name)}, 260, 520)
          file = new File([await c.convertToBlob({ type: 'image/png' })], ${JSON.stringify(name)}, { type: 'image/png' })
        } else file = new File(['메모'], ${JSON.stringify(name)}, { type: 'text/plain' })
        const form = new FormData(); form.append('file', file)
        if (!${picture ? 'true' : 'false'}) form.append('kind', 'file')
        const r = await fetch('/api/workspaces/${workspaceId}/files', { method: 'POST', body: form })
        return (await r.json()).file?.id ?? null
      })()`)
    const names = [`첫째-${stamp}.png`, `메모-${stamp}.txt`, `둘째-${stamp}.png`, `셋째-${stamp}.png`]
    const ids = []
    for (const name of names) ids.push(await upload(name, name.endsWith('.png')))
    const [first, memo, second, third] = ids

    const db = (await api('POST', '/databases', { name: `그림 칸 ${stamp}` })).database
    const titleId = (await api('GET', `/views/${db.defaultViewId}`)).view.columns.find((c) => c.type === 'title').propertyId
    const filesProp = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '첨부', type: 'files' })).property.id
    const mkRow = async (title, files) => {
      const row = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }] })).row.id
      await api('PATCH', `/rows/${row}`, { cells: [{ propertyId: filesProp, value: { type: 'files', files } }] })
      return row
    }
    // 칩 셋을 차례로 누른다 — 줄바꿈을 끈 칸은 한 줄이라 뒤의 칩이 잘린다(CW-2)
    await api('PATCH', `/views/${db.defaultViewId}/columns/${filesProp}`, { wrap: true })
    const named = (id) => ({ id, name: names[ids.indexOf(id)] })
    const row = await mkRow('그림 셋', [named(first), named(memo), named(second)])
    const single = await mkRow('그림 하나', [named(third)])
    const stored = (await api('GET', `/views/${db.defaultViewId}/rows`)).rows.find((r) => r.id === row)?.properties?.[filesProp]?.files ?? []
    check('전제 — 파일 넷을 올리고 그 가운데 셋이 첫 행의 칸에 든다', ids.every((id) => typeof id === 'string') && stored.length === 3, JSON.stringify({ ids, stored }))

    const DIALOG = '[data-testid="image-viewer"]'
    const viewerState = () => evaluate(`(() => {
        const d = document.querySelector('${DIALOG}'); if (!d) return null
        const a = d.querySelector('a')
        return { count: d.querySelector('[data-testid="image-viewer-count"]').textContent, label: d.getAttribute('aria-label'),
          caption: d.querySelector('[data-testid="image-viewer-caption"]')?.textContent ?? null, src: d.querySelector('img').getAttribute('src'),
          link: a?.textContent ?? null, href: a?.getAttribute('href') ?? null }
      })()`)
    const ready = () => waitFor(`(() => { const i = document.querySelector('${DIALOG} img'); return !!i && i.naturalWidth > 0 && i.style.width !== '' })()`, 15000)
    const closed = () => waitFor(`!document.querySelector('${DIALOG}')`, 5000)
    const pageTargets = async () => (await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json()).filter((t) => t.type === 'page')
    const known = new Set((await pageTargets()).map((t) => t.id))
    /** 누르기가 연 새 탭들 — 있으면 닫고 주 탭을 앞에 세운다. `wait` 동안 하나라도 서기를 기다린다. */
    const strayTabs = async (wait) => {
      let strays = []
      for (let waited = 0; waited <= wait && strays.length === 0; waited += 200) {
        await sleep(200)
        strays = (await pageTargets()).filter((t) => !known.has(t.id))
      }
      for (const t of strays) await send('Target.closeTarget', { targetId: t.id }).catch(() => undefined)
      if (strays.length > 0) await send('Page.bringToFront')
      return strays.length
    }
    const recordClicks = () => evaluate(`(() => { window.__iz2 = []; addEventListener('click', (e) => window.__iz2.push(e), true); return true })()`)
    const prevented = () => evaluate(`window.__iz2.at(-1)?.defaultPrevented ?? null`)
    const center = async (selector) => {
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`)
      await waitSteady(selector)
      const r = await rect(selector)
      return { x: r.x + r.w / 2, y: r.y + r.h / 2 }
    }
    const press1 = async (selector, modifiers = 0, button = 'left') => {
      const p = await center(selector)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none', buttons: 0, modifiers })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1, modifiers })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button, buttons: 0, clickCount: 1, modifiers })
    }
    const enter = async () => {
      const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: '\r' })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const chip = (id) => `[data-testid="db-file-chip"][data-file-id="${id}"]`
    const CELL_CHIP = (id) => `tr[data-row-id="${row}"] ${chip(id)}`
    const focused = (selector) => evaluate(`document.activeElement === document.querySelector(${JSON.stringify(selector)})`)
    const tableState = () => evaluate(`JSON.stringify({ editor: !!document.querySelector('[data-testid="db-files-editor"]'),
        picked: document.querySelectorAll('[data-testid="db-table"] tbody input:checked').length,
        menu: !!document.querySelector('[data-testid="db-row-menu"]') })`)
    const thumbsReady = (scope) => waitFor(`(() => { const l = [...document.querySelectorAll(${JSON.stringify(scope + ' [data-testid="db-file-thumb"]')})]; return l.length > 0 && l.every((i) => i.complete && i.naturalWidth > 0) })()`, 15000)

    // ① 표 — 그냥 누르기
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitHydrated(CELL_CHIP(second), 15000)
    await thumbsReady(`tr[data-row-id="${row}"]`)
    await recordClicks()
    const idle = await tableState()
    await press1(CELL_CHIP(second))
    const opened = (await ready()) && (await viewerState())
    const clickPrevented = await prevented()
    const tabsOnClick = await strayTabs(800)
    check('★ 그림 칩을 그냥 누르면 창이 열린다 — 새 탭은 열리지 않는다', opened !== false && clickPrevented === true && tabsOnClick === 0, JSON.stringify({ opened, clickPrevented, tabsOnClick }))
    check('★ 넘기는 목록은 그 칸의 그림만(글 파일은 빠진다) · 누른 그림부터 · 이름이 대체 글과 캡션 · 내려받기 ?download=1',
      opened !== false && opened.count === '2 / 2' && opened.label === named(second).name && opened.caption === named(second).name && opened.src.includes(second) && opened.link === '내려받기' && opened.href === `${opened.src}?download=1`,
      JSON.stringify(opened))
    await snap('iz2_table.png')
    await key('ArrowLeft')
    await ready()
    const prev = await viewerState()
    await key('ArrowLeft')
    const still = await viewerState()
    check('★ 이전 그림은 칸의 첫 그림이고 거기서 멈춘다', prev?.count === '1 / 2' && prev.src.includes(first) && prev.caption === named(first).name && still?.count === '1 / 2', JSON.stringify({ prev, still }))
    // 창 안의 오른쪽 누름은 행 메뉴를 열지 않는다(React 이벤트가 칸 · 행으로 오르지 않는다)
    await press1(`${DIALOG} [data-testid="image-viewer-image"]`, 0, 'right')
    await sleep(400)
    check('★ 창 안의 그림을 오른쪽 눌러도 행 메뉴가 서지 않고 칸 · 행이 그대로다', (await tableState()) === idle, JSON.stringify({ idle, now: await tableState() }))
    await key('Escape')
    const gone = await closed()
    await sleep(300)
    check('★ Escape 로 닫으면 누른 칩에 포커스 · 칸은 편집에 들어가지 않고 행도 골라지지 않는다',
      gone && (await focused(CELL_CHIP(second))) && (await tableState()) === idle, JSON.stringify({ gone, focus: await evaluate(`document.activeElement?.outerHTML.slice(0, 160)`), idle, now: await tableState() }))

    // ② Enter — 칩에 포커스를 둔 채
    await enter()
    const byEnter = (await ready()) && (await viewerState())
    const tabsOnEnter = await strayTabs(800)
    check('★ 칩에 포커스를 두고 Enter 면 열린다 — 새 탭도 칸 편집기도 없다', byEnter !== false && byEnter.src.includes(second) && tabsOnEnter === 0 && (await tableState()) === idle, JSON.stringify({ byEnter, tabsOnEnter }))
    await key('Escape')
    await closed()

    // ③ Ctrl+누르기 · 글 파일 — 지금 그대로
    await press1(CELL_CHIP(first), MOD)
    const tabsOnCtrl = await strayTabs(8000)
    const ctrlPrevented = await prevented()
    check('★ Ctrl+누르기는 창을 열지 않고 새 탭이다', (await viewerState()) === null && ctrlPrevented === false && tabsOnCtrl === 1, JSON.stringify({ tabsOnCtrl, ctrlPrevented }))
    // 글 파일의 새 탭은 내려받기가 되므로 주소를 걷고 누른다 — 누름을 가로채지 않는 것만 본다
    const memoHref = await evaluate(`(() => { const a = document.querySelector(${JSON.stringify(CELL_CHIP(memo))}); const h = a.getAttribute('href'); a.removeAttribute('href'); return h })()`)
    await press1(CELL_CHIP(memo))
    await sleep(700)
    const memoPrevented = await prevented()
    check('★ 그림이 아닌 파일의 칩은 지금 그대로 — 누름을 막지 않고 창도 없다', memoPrevented === false && (await viewerState()) === null, JSON.stringify({ memoPrevented }))
    await evaluate(`document.querySelector(${JSON.stringify(CELL_CHIP(memo))}).setAttribute('href', ${JSON.stringify(memoHref)})`)

    // ④ 행 페이지 — 그림이 하나인 행(여러 개면 행 페이지의 36px 칸에서 첫 칩이 잘려 누를 수 없다 — 이 조각 전부터의 모양)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${single}` })
    const RECORD = `[data-testid="row-properties"] ${chip(third)}`
    await waitHydrated(RECORD, 15000)
    await thumbsReady('[data-testid="row-properties"]')
    await recordClicks()
    await press1(RECORD)
    const onRecord = (await ready()) && (await viewerState())
    const tabsOnRecord = await strayTabs(800)
    check('★ 행 페이지의 파일 칸도 같은 창 — 그림 하나 · 새 탭 없음', onRecord !== false && onRecord.count === '' && onRecord.src.includes(third) && tabsOnRecord === 0, JSON.stringify({ onRecord, tabsOnRecord }))
    await key('Escape')
    check('행 페이지에서 닫으면 누른 칩에 포커스', (await closed()) && (await focused(RECORD)))

    // ⑤ 행 피크 — Escape 는 창만 닫는다
    await api('PATCH', `/views/${db.defaultViewId}`, { openPagesIn: 'side_peek' })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    const OPENER = `tr[data-row-id="${single}"] [data-testid="db-row-open"]`
    await waitHydrated(OPENER, 15000)
    await clickSelector(OPENER)
    const PEEKED = `[data-testid="row-peek"] ${chip(third)}`
    await waitHydrated(PEEKED, 15000)
    await thumbsReady('[data-testid="row-peek"]')
    await press1(PEEKED)
    const inPeek = (await ready()) && (await viewerState())
    await key('Escape')
    const peekGone = await closed()
    await sleep(400)
    check('★ 행 피크의 파일 칸 — 창이 열리고 Escape 는 창만 닫는다(피크는 열린 채 · 포커스는 그 칩)',
      inPeek !== false && inPeek.src.includes(third) && peekGone && (await focused(PEEKED)) && (await evaluate(`location.search.includes('peek=${single}')`)), JSON.stringify({ inPeek, peekGone }))

    // ⑥ 커버 — 바깥 주소 · 올린 파일 · 내장 · 볼 수만 있는 사람
    const VIEW = '[data-testid="page-cover-view"]'
    const buttons = () => evaluate(`JSON.stringify([...document.querySelectorAll('[data-testid="page-cover"] button')].map((b) => b.textContent))`)
    const openPage = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitHydrated('[data-testid="page-cover"]', 15000)
      await waitFor(`(() => { const i = document.querySelector('[data-testid="page-cover"] img'); return !i || (i.complete && i.naturalWidth > 0) })()`, 15000)
    }
    await api('PATCH', `/pages/${page}`, { cover: { type: 'external', url: `${BASE}/globe.svg` } })
    await openPage()
    await waitHydrated(VIEW)
    check('★ 그림 커버에는 "크게 보기" 가 커버 바꾸기 · 위치 조정 앞에 선다', (await buttons()) === JSON.stringify(['크게 보기', '커버 바꾸기', '위치 조정']), await buttons())
    const banner = await center('[data-testid="page-cover"]')
    await click(banner.x, banner.y)
    await sleep(500)
    check('커버를 누르기만 하면 아무 일도 없다', (await viewerState()) === null)
    await move(banner.x, banner.y)
    await snap('iz2_cover_button.png')
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    await snap('iz2_cover_button_dark.png')
    await press1(VIEW)
    const external = (await ready()) && (await viewerState())
    await snap('iz2_cover_viewer_dark.png')
    await send('Emulation.setEmulatedMedia', { features: [] })
    check('★ 바깥 주소 커버 — 그림 하나 · 캡션 없음 · "페이지 커버" · 원본 열기',
      external !== false && external.count === '' && external.caption === null && external.label === '페이지 커버' && external.link === '원본 열기' && external.src === `${BASE}/globe.svg`, JSON.stringify(external))
    await key('Escape')
    check('★ 닫으면 "크게 보기" 단추에 포커스', (await closed()) && (await focused(VIEW)))

    await api('PATCH', `/pages/${page}`, { cover: { type: 'file', file_id: third } })
    await openPage()
    await waitHydrated(VIEW)
    await press1(VIEW)
    const uploaded = (await ready()) && (await viewerState())
    check('★ 올린 커버 — 내려받기(?download=1)', uploaded !== false && uploaded.link === '내려받기' && uploaded.src.includes(third) && uploaded.href === `${uploaded.src}?download=1`, JSON.stringify(uploaded))
    await key('Escape')
    await closed()

    // 위치 조정은 전처럼 — 조정 중에는 "크게 보기" 가 없다
    const position = () => evaluate(`Number(document.querySelector('[data-testid="page-cover"]').dataset.coverPosition)`)
    const was = await position()
    await press1('[data-testid="page-cover-reposition"]')
    const sliding = (await waitFor(`!!document.querySelector('[data-testid="page-cover-reposition-surface"]')`, 5000)) && !(await evaluate(`!!document.querySelector('${VIEW}')`))
    await evaluate(`document.querySelector('[data-testid="page-cover-reposition-surface"]').focus()`)
    await key('ArrowUp')
    await enter()
    const moved = await waitFor(`!document.querySelector('[data-testid="page-cover-reposition-surface"]') && !!document.querySelector('${VIEW}')`, 5000)
    check('★ 위치 조정은 전처럼 — 조정 중에는 "크게 보기" 가 없고 저장하면 돌아온다', sliding && moved && (await position()) > was, JSON.stringify({ sliding, moved, was, now: await position() }))

    await api('PATCH', `/pages/${page}`, { cover: { type: 'gallery', gallery: 'gradient_1' } })
    await openPage()
    await waitHydrated('[data-testid="page-cover-change"]')
    check('★ 내장 커버에는 "크게 보기" 가 없다', (await buttons()) === JSON.stringify(['커버 바꾸기']), await buttons())

    await api('PATCH', `/pages/${page}`, { cover: { type: 'file', file_id: third } })
    const mate = await joinAs(workspaceId, await createUser(`커버 보는 동료 ${stamp}`), 'member')
    try {
      await fetch(`${pagesUrl}/${page}/access`, { method: 'POST', headers: authed, body: JSON.stringify({ action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'view' }) })
      await browseAs(mate.token)
      await openPage()
      await waitHydrated(VIEW)
      const only = await buttons()
      await press1(VIEW)
      const viewed = (await ready()) && (await viewerState())
      check('★ 볼 수만 있는 사람에게도 "크게 보기" 하나가 서고 열린다', only === JSON.stringify(['크게 보기']) && viewed !== false && viewed.src.includes(third), JSON.stringify({ only, viewed }))
      await key('Escape')
      await closed()
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
