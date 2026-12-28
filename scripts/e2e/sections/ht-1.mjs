import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, createUser, ctx, evaluate, joinAs, key, MOD, readBody, saveBody, sectionIf, sectionThrew, send, session, snap,
    textRun, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('긴 제목의 줄바꿈과 Enter (HT-1)')) { try {
    // 제목 칸은 textarea 다 — 긴 제목은 줄을 바꿔 다 보이고, Enter 는 본문 첫머리로 이어 쓴다(정본 [보강 HT-1]). 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const { getPage } = await import(new URL('../../../src/lib/block/page.ts', import.meta.url).href)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const api = async (method, path, body) => (await fetch(`${BASE}/api/workspaces/${workspaceId}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json()
    const para = (text) => ({ id: randomUUID(), type: 'paragraph', title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    const pages = []
    const make = async (title, blocks) => {
      const id = (await api('POST', '/pages', { title, privateTop: true })).page.id
      pages.push(id)
      if (blocks !== undefined) await saveBody(id, { blocks })
      return id
    }
    const TITLE = 'textarea[aria-label="페이지 제목"]'
    const NAME = 'textarea[aria-label="데이터베이스 이름"]'
    const PEEK = '[data-testid="row-peek"]'
    const PAGE = '[data-frame="page"]'
    const longKorean = `긴 제목 ${stamp} ` + '가을 학기 워크숍 준비와 뒤풀이 장소 예약 그리고 참석자 명단 정리 '.repeat(3).trim()
    const longLatin = `https://example.invalid/${stamp}/` + 'averyveryverylongsegmentwithoutanyspaceatall'.repeat(4)
    /** 제목 칸의 모양 — 높이 · 넘침. */
    const shapeOf = (sel) => evaluate(`(() => { const e = document.querySelector('${sel}'); if (!e) return null; const r = e.getBoundingClientRect()
        return { h: Math.round(r.height), sh: e.scrollHeight, st: e.scrollTop, sw: e.scrollWidth, cw: e.clientWidth, right: Math.round(r.right), line: parseFloat(getComputedStyle(e).lineHeight), readOnly: e.readOnly ?? null, value: e.value ?? e.textContent } })()`)
    // 글꼴의 위아래가 줄 높이보다 커서 **한 줄짜리도** scrollHeight 가 조금 크다(40px/48px 는 2px · 36px/40px 는 4px) — 줄이 하나라도 잘리면 40px 넘게 넘친다
    const fits = (s) => s !== null && s.sw <= s.cw && s.h % s.line === 0 && s.sh <= s.h + 4 && s.st === 0
    const whole = (s) => fits(s) && s.h >= s.line * 2
    const open = async (url, sel) => {
      await send('Page.navigate', { url: `${BASE}${url}` })
      await waitFor(`!!document.querySelector('${sel}')`, 15000)
      await waitSteady(sel)
    }
    const openPage = async (id) => {
      await open(`/w/${workspaceId}/${id}`, TITLE)
      await waitFor(`!!document.querySelector('.blk-editor')`, 15000)
      await waitHydrated('section[aria-label="본문"]')
      await sleep(300)
    }
    /** 그 칸의 글 끝(at 이 있으면 그 자리)에 캐럿을 둔다. */
    const caretIn = async (sel, at = null) => {
      await evaluate(`(() => { const e = document.querySelector('${sel}'); e.focus(); const n = ${at === null ? 'e.value.length' : at}; e.setSelectionRange(n, n) })()`)
      await waitFor(`document.activeElement === document.querySelector('${sel}')`, 3000)
      await sleep(80)
    }
    const blocksIn = (frame) => evaluate(`[...document.querySelectorAll('${frame} .blk-editor [data-block-id] > .blk')].map((e) => e.textContent).join('|')`)
    const bodyText = async (id) => (await readBody(id)).doc.blocks.map((b) => (b.title ?? []).map((t) => t.text?.content ?? '').join('')).join('|')
    const titleOf = async (id) => (await getPage(ctx, id))?.plainTitle
    const inEditor = (frame) => evaluate(`document.activeElement?.classList.contains('blk-editor') === true && !!document.activeElement.closest('${frame}')`)
    const type = async (text) => { await send('Input.insertText', { text }); await sleep(80) }
    const patches = (since) => e2e.cdp.recentRequests(since).filter((r) => r.startsWith('PATCH '))
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })

      // ── ① 다 보인다 ──
      const long = await make(longKorean, [para('첫 줄')])
      await openPage(long)
      const korean = await shapeOf(TITLE)
      check('★ 긴 한글 제목이 잘리지 않고 여러 줄로 선다', whole(korean) && korean.line === 48, JSON.stringify(korean))
      const crumb = await evaluate(`(() => { const nav = document.querySelector('[data-testid="page-topbar"] nav[aria-label="상위 경로"]'); const last = nav.querySelector('span.text-neutral-400')
          return { h: Math.round(nav.getBoundingClientRect().height), cut: last.scrollWidth > last.clientWidth, title: last.title } })()`)
      check('★ 상단 경로는 긴 이름을 한 줄로 줄이고, 마우스를 올리면 전체 이름이 보인다', crumb.h < 32 && crumb.cut && crumb.title === longKorean, JSON.stringify(crumb))
      await api('PATCH', `/pages/${long}`, { icon: { type: 'emoji', emoji: '🍂' }, cover: { type: 'gallery', gallery: 'gradient_1' } })
      await openPage(long)
      await waitFor(`!!document.querySelector('[data-page-cover]')`, 8000)
      await snap('ht1_page.png')
      const latin = await make(longLatin, [para('첫 줄')])
      await openPage(latin)
      const url = await shapeOf(TITLE)
      const column = await evaluate(`Math.round(document.querySelector('[data-title-body]').getBoundingClientRect().right)`)
      check('★ 빈칸 없는 긴 영문 · 주소도 칸 밖으로 나가지 않는다', whole(url) && url.right <= column, JSON.stringify({ url, column }))

      // ── ② 치는 동안 따라간다 ──
      const growing = await make('짧은 제목', [para('첫 줄')])
      await openPage(growing)
      const short = await shapeOf(TITLE)
      await caretIn(TITLE)
      await type(' 그리고 화면 폭을 넘길 만큼 길게 이어 쓴 뒷말이 계속 붙어서 다음 줄로 넘어간다')
      const grown = await shapeOf(TITLE)
      await evaluate(`document.querySelector('${TITLE}').select()`)
      await type('다시 짧게')
      const shrunk = await shapeOf(TITLE)
      check('★ 치는 동안 높이가 따라간다 — 한 줄은 48px 그대로', short.h === 48 && whole(grown) && shrunk.h === 48 && fits(shrunk), JSON.stringify({ short, grown, shrunk }))
      await evaluate(`(() => { const e = document.querySelector('${TITLE}'); e.select() })()`)
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await sleep(100)
      const blank = await shapeOf(TITLE)
      check('빈 제목도 한 줄 높이가 선다', blank.value === '' && blank.h === 48, JSON.stringify(blank))

      // ── ③ 자바스크립트가 돌기 전에도 같은 높이 ──
      // 앱의 JS 조각을 막고 연다 — 서버가 그린 HTML · CSS 만 선다(`setScriptExecutionDisabled` 는 그동안의 평가가 돌아오지 않았다)
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Network.setCacheDisabled', { cacheDisabled: true })
      await send('Network.setBlockedURLs', { urls: ['*.js'] })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${latin}` })
      await waitFor(`document.readyState === 'complete' && !!document.querySelector('${TITLE}')`, 20000)
      await sleep(800)
      const bare = await shapeOf(TITLE)
      const unhydrated = await evaluate(`Object.keys(document.querySelector('${TITLE}') ?? {}).every((k) => !k.startsWith('__react'))`)
      await send('Network.setBlockedURLs', { urls: [] })
      await send('Network.setCacheDisabled', { cacheDisabled: false })
      await send('Network.setBypassServiceWorker', { bypass: false })
      check('★ 자바스크립트가 돌기 전에도 같은 높이다 — 서버가 그린 첫 화면부터', unhydrated && bare.h === url.h, JSON.stringify({ unhydrated, bare, url }))

      // ── ④ 제목은 한 줄 글이다 ──
      const pasted = await make('앞뒤', [para('첫 줄')])
      await openPage(pasted)
      await caretIn(TITLE, 1)
      await type('하나 \n\n 둘\n셋')
      const one = await evaluate(`(() => { const e = document.querySelector('${TITLE}'); return { value: e.value, at: e.selectionStart } })()`)
      check('★ 여러 줄을 붙여넣으면 한 줄이 되고 캐럿은 붙인 글 바로 뒤', one.value === '앞하나 둘 셋뒤' && one.at === '앞하나 둘 셋'.length, JSON.stringify(one))

      // Escape 는 고친 글을 버린다 — 되돌리기 전의 글이 blur 에 실려 저장되면 안 된다
      const escPage = await make('그대로', [para('첫 줄')])
      await openPage(escPage)
      await caretIn(TITLE)
      const escSince = Date.now()
      await type(' 버릴 글')
      const escTyped = (await shapeOf(TITLE)).value
      await key('Escape')
      await sleep(800)
      const escAfter = (await shapeOf(TITLE)).value
      check('★ Escape 는 고친 글을 버린다 — 저장하지 않는다',
        escTyped === '그대로 버릴 글' && escAfter === '그대로' && (await titleOf(escPage)) === '그대로' && patches(escSince).length === 0,
        JSON.stringify({ escTyped, escAfter, stored: await titleOf(escPage), sent: patches(escSince) }))

      const broken = await make('두 줄', [para('첫 줄')])
      // 앱의 PATCH 는 줄바꿈을 빈칸으로 고쳐 담는다 — 남아 있는 줄바꿈은 행에 직접 둔다
      await dbQuery(`UPDATE block SET properties = jsonb_set(properties, '{title}', $2::jsonb) WHERE id = $1`, [broken, JSON.stringify([textRun('윗말\n아랫말')])])
      await openPage(broken)
      const stored = await titleOf(broken)
      const kept = await shapeOf(TITLE)
      const since = Date.now()
      await caretIn(TITLE)
      await evaluate(`document.querySelector('${TITLE}').blur()`)
      await sleep(800)
      check('★ 저장된 줄바꿈은 빼고 한 줄로 보이며, 열었다 떠나기만 하면 PATCH 가 없다',
        stored.includes('\n') && kept.value === '윗말아랫말' && kept.h === 48 && patches(since).length === 0 && (await titleOf(broken)) === stored,
        JSON.stringify({ stored, kept, sent: patches(since) }))

      // ── ⑤ Enter — 본문 첫머리로 ──
      const filled = await make('글 앞', [para('첫 줄')])
      await openPage(filled)
      await caretIn(TITLE)
      await key('Enter')
      await sleep(150)
      const made = await blocksIn(PAGE)
      const there = await inEditor(PAGE)
      await key('z', MOD)
      await sleep(200)
      check('★ 첫 블록이 글이면 맨 앞에 빈 문단을 만들고 캐럿 — 되돌리기 한 번에 사라진다', made === '|첫 줄' && there && (await blocksIn(PAGE)) === '첫 줄', JSON.stringify({ made, there, after: await blocksIn(PAGE) }))
      await sleep(700)
      await caretIn(TITLE, 1)
      await type('!')
      await key('Enter')
      await sleep(150)
      await type('첫머리')
      const typed = await blocksIn(PAGE)
      await sleep(1500)
      check('★ Enter 가 제목을 저장하고(둘로 나누지 않는다) 본문에서 이어 친다',
        typed === '첫머리|첫 줄' && (await inEditor(PAGE)) && (await titleOf(filled)) === '글! 앞' && (await bodyText(filled)) === '첫머리|첫 줄',
        JSON.stringify({ typed, title: await titleOf(filled), body: await bodyText(filled) }))

      const empty = await make('빈 문단', [para(''), para('둘째')])
      await openPage(empty)
      await caretIn(TITLE)
      await key('Enter')
      await sleep(150)
      await type('여기')
      check('★ 첫 블록이 빈 문단이면 늘리지 않고 거기에', (await blocksIn(PAGE)) === '여기|둘째' && (await inEditor(PAGE)), await blocksIn(PAGE))

      const down = await make('아래로', [para('첫 줄')])
      await openPage(down)
      await caretIn(TITLE, 1)
      await key('ArrowDown')
      await sleep(100)
      const stayed = !(await inEditor(PAGE))
      await caretIn(TITLE)
      await key('ArrowDown')
      await sleep(100)
      const went = await inEditor(PAGE)
      await type('앞에 ')
      check('★ 제목 끝에서 ↓ 는 만들지 않고 첫 블록으로 (가운데에서는 제목에 남는다)', stayed && went && (await blocksIn(PAGE)) === '앞에 첫 줄', JSON.stringify({ stayed, went, blocks: await blocksIn(PAGE) }))

      // ── ⑥ 데이터베이스 · 행 · 템플릿 · 곁들여 보기 ──
      const host = await make(`곁들임 바깥 ${stamp}`)
      const db = (await api('POST', `/pages/${host}/databases`, { name: longKorean })).database
      const titleProperty = (await api('GET', `/data-sources/${db.dataSourceId}/properties`)).schema.properties.find((p) => p.type === 'title').id
      const row = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProperty, value: { type: 'title', title: [textRun(longKorean)] } }] })).row.id
      await saveBody(row, { blocks: [para('행의 글')] })
      await saveBody(host, { blocks: [para('바깥 글'), { id: db.id, type: 'database', title: [], properties: {}, format: {}, children: [] }] })

      await open(`/w/${workspaceId}/${host}?peek=${row}`, `${PEEK} textarea[data-testid="row-title"]`)
      await waitFor(`document.querySelector('${PEEK} .blk-editor')?.getAttribute('contenteditable') === 'true' && document.querySelector('${PAGE} .blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      await sleep(500)
      const peekTitle = await shapeOf(`${PEEK} textarea[data-testid="row-title"]`)
      await caretIn(`${PEEK} textarea[data-testid="row-title"]`)
      await key('Enter')
      await sleep(150)
      await type('옆에서')
      await sleep(1500)
      check('★ 곁들여 보기의 Enter 는 그 창 안의 본문으로 — 뒤의 페이지는 그대로',
        whole(peekTitle) && (await inEditor(PEEK)) && (await bodyText(row)) === '옆에서|행의 글' && (await bodyText(host)) === '바깥 글|',
        JSON.stringify({ peekTitle, row: await bodyText(row), host: await bodyText(host) }))

      await open(`/w/${workspaceId}/${row}`, 'textarea[data-testid="row-title"]')
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      await sleep(300)
      await caretIn('textarea[data-testid="row-title"]')
      await key('Enter')
      await sleep(150)
      await type('행 페이지')
      check('★ 행 페이지의 Enter 도 본문 첫머리로', (await blocksIn(PAGE)) === '행 페이지|옆에서|행의 글' && (await inEditor(PAGE)), await blocksIn(PAGE))

      await open(`/w/${workspaceId}/db/${db.id}`, NAME)
      const dbName = await shapeOf(NAME)
      const dbSince = Date.now()
      await caretIn(NAME)
      await key('Enter')
      await sleep(600)
      check('★ 긴 데이터베이스 이름도 다 보이고, Enter 는 포커스만 내려놓는다 (열었다 떠나기만 하면 PATCH 없음)',
        whole(dbName) && (await evaluate(`document.activeElement === document.body`)) && patches(dbSince).length === 0,
        JSON.stringify({ dbName, sent: patches(dbSince), focus: await evaluate(`(document.activeElement?.tagName ?? '') + ' ' + (document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.className ?? '')`) }))
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap('ht1_dark_db.png')
      await send('Emulation.setEmulatedMedia', { features: [] })

      const template = (await api('POST', `/data-sources/${db.dataSourceId}/templates`, { title: longKorean })).template.id
      await saveBody(template, { blocks: [para('틀의 글')] })
      await open(`/w/${workspaceId}/db/${db.id}/templates/${template}`, 'textarea[data-testid="template-title"]')
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      const templateTitle = await shapeOf('textarea[data-testid="template-title"]')
      await caretIn('textarea[data-testid="template-title"]')
      await key('Enter')
      await sleep(400)
      check('★ 긴 템플릿 이름도 다 보이고, Enter 는 본문을 건드리지 않는다',
        whole(templateTitle) && (await evaluate(`document.activeElement === document.body`)) && (await evaluate(`document.querySelectorAll('.blk-editor [data-block-id]').length`)) === 1,
        JSON.stringify(templateTitle))

      // ── ⑦ 폭 390 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false })
      await openPage(latin)
      const narrow = await shapeOf(TITLE)
      check('★ 폭 390 에서도 다 보이고 가로로 넘치지 않는다', whole(narrow) && narrow.right <= 390, JSON.stringify(narrow))
      await openPage(long)
      await snap('ht1_390.png')
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })

      // ── ⑧ 볼 수만 있는 사람 ──
      const viewer = await joinAs(workspaceId, await createUser(`긴 제목 읽는 동료 ${stamp}`), 'member')
      await api('POST', `/pages/${latin}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      await send('Network.setCookie', { name: 'nc_session', value: viewer.token, domain: 'localhost', path: '/', httpOnly: true })
      await openPage(latin)
      const seen = await shapeOf(TITLE)
      const before = await blocksIn(PAGE)
      await caretIn(TITLE)
      await key('Enter')
      await sleep(300)
      check('★ 볼 수만 있는 사람에게 다 보이고, Enter 는 아무것도 만들지 않는다',
        whole(seen) && seen.readOnly === true && !(await inEditor(PAGE)) && (await blocksIn(PAGE)) === before,
        JSON.stringify({ seen, before }))
    } finally {
      await send('Network.setBlockedURLs', { urls: [] }).catch(() => undefined)
      await send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => undefined)
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true }).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined)
      for (const id of pages) await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
