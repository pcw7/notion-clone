import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, clickSelector, createUser, evaluate, has, joinAs, key, openTab, pageMentionRun, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, setDark, snap, textRun, typeText, waitFor, waitHydrated,
  } = e2e

  if (sectionIf('단어 수 (CN-1)')) { try {
    // 정본 §3.4 [보강 CN-1]. 페이지 메뉴 맨 아래의 "단어 n개 · 글자 n자" — 열 때 센다. 자기 워크스페이스를 만들고 끝에 지운다.
    const stamp = Date.now().toString(36)
    const { grantAccess, revokeAccess, stopInheriting } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const wsName = `CN1 ${stamp}`
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: authed, body: JSON.stringify({ name: wsName }) })).json()).workspaceId
    const owned = await resolveSessionContext(session, ws)
    const mate = await joinAs(ws, await createUser(`단어 수 동료 ${stamp}`), 'member')
    const call = async (method, path, body) => {
      const r = await fetch(`${BASE}/api/workspaces/${ws}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    const pageOf = async (title, parentPageId = null) => (await call('POST', '/pages', { title, parentPageId })).body.page.id
    const mk = (type, title, extra = {}) => ({ id: randomUUID(), type, title: title === '' ? [] : [textRun(title)], properties: {}, format: {}, children: [], ...extra })

    const LIST = '[data-testid="page-menu-list"]'
    const BUTTON = '[data-testid="page-menu"]'
    const BOX = `${LIST} [data-testid="word-count"]`
    const TOTAL = '[data-testid="word-count-total"]'
    const SELECTED = '[data-testid="word-count-selected"]'
    const line = (words, chars) => `단어 ${words.toLocaleString('ko-KR')}개 · 글자 ${chars.toLocaleString('ko-KR')}자`
    const textOf = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`)
    const totalIs = (expected, ms = 10000) => waitFor(`document.querySelector('${TOTAL}')?.textContent === ${JSON.stringify(expected)}`, ms)
    const editorOn = () => waitFor(`document.querySelector('section[aria-label="본문"]')?.getAttribute('data-online') === 'true'`, 20000)
    const open = async (path) => {
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url: `${BASE}${path}` })
    }
    const openPage = async (id) => {
      await open(`/w/${ws}/${id}`)
      await editorOn()
      await waitHydrated(BUTTON, 20000)
    }
    const expanded = () => evaluate(`document.querySelector('${BUTTON}').getAttribute('aria-expanded') === 'true'`)
    const openMenu = async () => {
      if (!(await expanded())) await clickSelector(BUTTON)
    }
    const closeMenu = async () => {
      await key('Escape')
      await waitFor(`document.querySelector('${LIST}').hidden`, 5000)
    }
    /** 첫 블록의 글을 마우스로 끌어 모두 고른다(헤드리스의 Shift+End 는 선택을 넓히지 않는다). */
    const selectFirst = async () => {
      const r = await evaluate(`(() => { const r = document.querySelector('.blk-editor [data-block-id] > *').getBoundingClientRect()
          return { left: r.left, right: r.right, y: r.top + r.height / 2 } })()`)
      const mouse = (type, x, buttons) => send('Input.dispatchMouseEvent', { type, x, y: r.y, button: 'left', buttons, clickCount: 1 })
      // 앞 클릭과 이어진 두 번 누르기로 읽히지 않게
      await sleep(600)
      await mouse('mousePressed', r.left + 1, 1)
      for (let i = 1; i <= 5; i += 1) await mouse('mouseMoved', r.left + ((r.right - 4 - r.left) * i) / 5, 1)
      await mouse('mouseReleased', r.right - 4, 0)
      await sleep(200)
    }

    try {
      // ── 빈 페이지 · 쓴 글 ──
      const empty = await pageOf(`빈 글 ${stamp}`)
      await openPage(empty)
      check('메뉴를 열기 전에는 셈하지 않는다', !(await has(TOTAL)))
      await openMenu()
      check('★ 빈 페이지는 0 — 제목은 세지 않는다', await totalIs(line(0, 0)), await textOf(BOX))
      check('골라 둔 글자가 없으면 "고른 부분" 이 없다', !(await has(SELECTED)))
      check('누르는 것이 아니라 글이다', await evaluate(`!document.querySelector('${BOX}').closest('button, a, [role^="menuitem"]') && !document.querySelector('${BOX} button, ${BOX} a')`))
      await closeMenu()
      await clickSelector('.blk-editor [data-block-id]')
      await typeText('하나 둘 셋')
      await openMenu()
      check('★ 글을 쓰고 열면 그 수', await totalIs(line(3, 4)), await textOf(BOX))
      await closeMenu()

      // ── 여러 블록 ──
      const top = await pageOf(`세는 글 ${stamp}`)
      const child = await pageOf('멘션대상', top)
      const saved = await savePageBody(owned.context, top, {
        blocks: [
          mk('paragraph', '안녕하세요 반갑습니다'),
          mk('heading_2', 'Hello world'),
          mk('code', 'const a = 1', { properties: { language: 'javascript', caption: [textRun('설명')] } }),
          mk('table', '', { children: [mk('table_row', '', { properties: { cells: [[textRun('표')], [textRun('칸')]] } })] }),
          mk('toggle', '접는 줄', { children: [mk('paragraph', '접힌 글')] }),
          { ...mk('paragraph', ''), title: [textRun('참고 '), pageMentionRun(child)] },
          { id: child, type: 'page', title: [], properties: {}, format: {}, children: [] },
        ],
      })
      check('전제 — 본문을 채운다', saved.ok, JSON.stringify(saved.ok ? '' : saved))
      // 2+2+3(코드)+1(캡션)+2(표)+2+2+2(참고 · 멘션) · 하위 페이지의 제목은 빠진다
      const all = line(16, 44)
      await openPage(top)
      await waitFor(`document.querySelector('.blk-editor .blk-mention')?.textContent.includes('멘션대상')`, 15000)
      await openMenu()
      check('★ 문단 · 제목 · 코드와 캡션 · 표 · 접힌 토글 · 멘션의 이름을 센다(하위 페이지의 제목은 아니다)', await totalIs(all), await textOf(BOX))
      check('메뉴 맨 아래 — 구분선 뒤', await evaluate(`(() => { const b = document.querySelector('${BOX}'); return b.parentElement.lastElementChild === b && b.previousElementSibling.getAttribute('role') === 'separator' })()`))
      const fits = await evaluate(`(() => { const l = document.querySelector('${LIST}'); l.scrollTop = l.scrollHeight
          const r = document.querySelector('${TOTAL}').getBoundingClientRect(); const out = { bottom: r.bottom, height: innerHeight, card: l.getBoundingClientRect().bottom }; return out })()`)
      check('★ 낮은 창에서도 카드 안을 굴려 새 줄에 닿는다', fits.bottom <= fits.height && fits.card <= fits.height, JSON.stringify(fits))
      await snap('cn1-menu-light.png')
      await setDark(true)
      await snap('cn1-menu-dark.png')
      await setDark(false)
      await closeMenu()

      // ── 고른 부분 ──
      await clickSelector('.blk-editor [data-block-id]')
      await selectFirst()
      check('전제 — 첫 문단을 골랐다', await evaluate(`getSelection().toString() === '안녕하세요 반갑습니다'`), await evaluate('getSelection().toString()'))
      await openMenu()
      check('★ 골라 둔 채 열면 "고른 부분" 이 한 줄 더', await waitFor(`document.querySelector('${SELECTED}')?.textContent === ${JSON.stringify(`고른 부분: ${line(2, 10)}`)}`, 5000), await textOf(BOX))
      check('전체의 수는 그대로 · 고른 부분이 위', (await textOf(TOTAL)) === all && (await evaluate(`document.querySelector('${SELECTED}').nextElementSibling === document.querySelector('${TOTAL}')`)))
      await snap('cn1-selected.png')

      // ── 동료가 치면 따라온다 ──
      const tab = await openTab(`${BASE}/w/${ws}/${top}`)
      try {
        check('전제 — 둘째 탭이 붙었다', await tab.waitFor(`document.querySelector('section[aria-label="본문"]')?.getAttribute('data-online') === 'true' && document.querySelector('.blk-editor').textContent.includes('반갑습니다')`, 20000))
        await tab.typeInBody(' 동료 글')
        check('★ 열어 둔 메뉴의 수가 동료의 편집을 따라온다', await totalIs(line(18, 47), 15000), await textOf(BOX))
      } finally {
        await tab.close()
      }
      await closeMenu()
      await clickSelector('.blk-editor [data-block-id]')
      await key('End')
      await openMenu()
      check('선택을 풀고 다시 열면 "고른 부분" 이 없다', (await totalIs(line(18, 47))) && !(await has(SELECTED)), await textOf(BOX))
      await closeMenu()
      await clickSelector('.blk-editor [data-block-id]')
      await selectFirst()
      await clickSelector('[aria-label="페이지 제목"]')
      await openMenu()
      check('★ 고른 뒤 제목 칸에 갔다 왔으면 옛 선택은 세지 않는다', (await totalIs(line(18, 47))) && !(await has(SELECTED)), await textOf(BOX))

      // ── 메뉴의 다른 줄 ──
      await clickSelector('[data-testid="suggestion-mode-toggle"]')
      check('★ 메뉴의 다른 줄이 그대로 눌린다', await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 5000))

      // ── 읽기 전용 · 잠긴 페이지 ──
      check('전제 — 잠근다', (await call('PUT', `/pages/${top}/lock`)).status === 200)
      await openPage(top)
      await openMenu()
      check('★ 잠긴 페이지에도 있다', await totalIs(line(18, 47)), await textOf(BOX))
      await stopInheriting(owned.context, empty)
      await grantAccess(owned.context, empty, { type: 'user', id: owned.context.userId }, 'full_access')
      await revokeAccess(owned.context, empty, { type: 'workspace_everyone' })
      await grantAccess(owned.context, empty, { type: 'user', id: mate.ctx.userId }, 'view')
      await browseAs(mate.token)
      try {
        await openPage(empty)
        check('전제 — 읽기 전용', await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false'`, 10000))
        await selectFirst()
        await openMenu()
        check('★ 읽기 전용에도 있다 — 고른 부분도', (await totalIs(line(3, 4))) && (await textOf(SELECTED)) === `고른 부분: ${line(3, 4)}`, await textOf(BOX))
      } finally {
        await browseAs(session)
      }

      // ── 행 페이지 · 데이터베이스 화면 ──
      const db = (await call('POST', '/databases', { name: `단어 표 ${stamp}` })).body.database
      const titleProp = (await call('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const row = (await call('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun('행 하나')] } }] })).body.row.id
      const rowSaved = await savePageBody(owned.context, row, { blocks: [mk('paragraph', '행의 본문')] })
      await openPage(row)
      await openMenu()
      check('★ 행 페이지에도 있다', rowSaved.ok && (await totalIs(line(2, 4))), await textOf(BOX))
      await open(`/w/${ws}/db/${db.id}`)
      await waitFor(`!!document.querySelector('thead th[data-property-id]')`, 20000)
      check('★ 데이터베이스 화면에는 없다', !(await has('[data-testid="word-count"]')))

      // ── 375px · 어두운 화면 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await openPage(top)
      await openMenu()
      await totalIs(line(18, 47))
      const narrow = await evaluate(`(() => { const r = document.querySelector('${BOX}').getBoundingClientRect(); const s = document.querySelector('${TOTAL}').getBoundingClientRect()
          return { left: r.left, right: r.right, height: s.height, scroll: document.documentElement.scrollWidth } })()`)
      check('★ 375px — 화면 안 · 한 줄 · 가로로 넘치지 않는다', narrow.left >= 0 && narrow.right <= 375 && narrow.height < 24 && narrow.scroll <= 375, JSON.stringify(narrow))
      await evaluate(`document.querySelector('${BOX}').scrollIntoView({ block: 'end' })`)
      await snap('cn1-375-light.png')
      await setDark(true)
      await snap('cn1-375-dark.png')
    } finally {
      await setDark(false).catch(() => undefined)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => undefined)
      await browseAs(session).catch(() => undefined)
      await send('Page.navigate', { url: 'about:blank' }).catch(() => undefined)
      await fetch(`${BASE}/api/workspaces/${ws}`, { method: 'DELETE', headers: authed, body: JSON.stringify({ confirmName: wsName }) }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
