import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, createUser, evaluate, has, inflightCount, joinAs, json, key, sectionIf, sectionThrew, send,
    session, setDark, SHIFT, snap, typeText, waitFor, waitSteady,
  } = e2e

  if (sectionIf('휴지통 거르기 (TF-1 · F-11-05)')) { try {
    // 정본 §3.4 [보강 TF-1]. 사이드바에는 수만 싣고 목록은 창을 열 때 받는다 — 원래 자리 · 지운 사람 · 언제, 거르기 셋 · 제목 검색 · "더 보기".
    // 자기 워크스페이스를 만들고 끝에 지운다 — E2E_ONLY 로 홀로 돈다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now().toString(36)
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const { grantAccess } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const wsName = `TF1 ${stamp}`
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: authed, body: JSON.stringify({ name: wsName }) })).json()).workspaceId
    await setWorkspacePlan(ws, 'business')
    const mateName = `휴지통 동료 ${stamp}`
    const mate = await joinAs(ws, await createUser(mateName), 'member')
    const asMate = { ...json, cookie: `nc_session=${mate.token}` }
    const ownerId = (await dbQuery(`SELECT user_id FROM workspace_member WHERE workspace_id = $1 AND role = 'owner'`, [ws]))[0].user_id
    const call = async (headers, method, path, body) => {
      const r = await fetch(`${BASE}/api/workspaces/${ws}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    const pageOf = async (title, where = { parentPageId: null }, headers = authed) => (await call(headers, 'POST', '/pages', { title, ...where })).body.page.id
    const bin = async (id, headers = authed) => (await call(headers, 'POST', `/pages/${id}/trash`, {})).status
    const shots = async (name) => {
      await snap(`tf1-${name}-light.png`)
      await setDark(true)
      await snap(`tf1-${name}-dark.png`)
      await setDark(false)
    }
    const TOGGLE = '[data-testid="trash-toggle"]'
    const PANEL = '[data-testid="trash-panel"]'
    const ENTRY = '[data-testid="trash-entry"]'
    const SEARCH = 'input[aria-label="휴지통 검색"]'
    const titles = () => evaluate(`[...document.querySelectorAll('${ENTRY} p:first-child')].map((p) => p.textContent.trim()).sort().join('|')`)
    const listed = (...want) => {
      const expected = [...want].sort().join('|')
      return waitFor(`(() => { const got = [...document.querySelectorAll('${ENTRY} p:first-child')].map((p) => p.textContent.trim()).sort().join('|'); return got === ${JSON.stringify(expected)} && document.querySelector('[data-testid="trash-results"]')?.getAttribute('aria-busy') === 'false' })()`, 10000)
    }
    const metaOf = (id, part) => evaluate(`document.querySelector('${ENTRY}[data-trash-id="${id}"] [data-testid="trash-entry-${part}"]')?.textContent ?? null`)
    const appears = (sel, ms = 10000) => waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, ms)
    const goHome = async () => {
      for (let waited = 0; inflightCount() > 0 && waited < 3000; waited += 50) await sleep(50)
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url: `${BASE}/w/${ws}` })
      return waitSteady(TOGGLE, 20000)
    }
    const openPanel = async () => {
      await clickSelector(TOGGLE)
      return appears(PANEL)
    }
    const pickMe = async (chip) => {
      await clickSelector(`[data-testid="trash-filter-${chip}"]`)
      await appears('[data-testid="trash-person-me"]')
      await clickSelector('[data-testid="trash-person-me"]')
    }
    const pickMate = async (chip) => {
      await clickSelector(`[data-testid="trash-filter-${chip}"]`)
      const option = `[...document.querySelectorAll('[data-testid="db-people-option"]')].find((e) => e.textContent.includes(${JSON.stringify(mateName)}))`
      await waitFor(`!!${option}`, 10000)
      await evaluate(`${option}.click()`)
    }
    const pickPlace = async (place) => {
      await clickSelector('[data-testid="trash-filter-place"]')
      await appears(`[data-testid="trash-place-option"][data-place="${place}"]`)
      await clickSelector(`[data-testid="trash-place-option"][data-place="${place}"]`)
    }
    const unpick = (chip) => clickSelector(`[data-testid="trash-filter-${chip}-remove"]`)
    /** 단추를 누르는 키 — `text` 가 있어야 브라우저가 클릭으로 바꾼다. */
    const enter = async () => {
      const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', unmodifiedText: '\r', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      const n = (name) => `${name} ${stamp}`
      const top = await pageOf(n('거름 상위'))
      const mid = await pageOf(n('거름 중간'), { parentPageId: top })
      const target = await pageOf(n('거름 대상'), { parentPageId: mid })
      const mine = await pageOf(n('거름 개인'), { privateTop: true })
      const edited = await pageOf(n('거름 동료가 고침'))
      const renamed = await call(asMate, 'PATCH', `/pages/${edited}`, { title: n('거름 동료가 고침') })
      const removed = await pageOf(n('거름 동료가 지움'), { parentPageId: top })
      const secretTop = await pageOf(n('비밀 상위'), { privateTop: true }, asMate)
      const secretChild = await pageOf(n('거름 비밀 아랫글'), { parentPageId: secretTop }, asMate)
      const granted = await grantAccess(mate.ctx, secretChild, { type: 'user', id: ownerId }, 'full_access')
      const binned = [await bin(target), await bin(mid), await bin(mine), await bin(edited), await bin(removed, asMate), await bin(secretChild, asMate)]
      check('전제 — 두 사람이 여섯 개를 지웠다', renamed.status === 200 && granted.ok === true && binned.every((s) => s === 200), JSON.stringify({ renamed: renamed.status, granted, binned }))
      const ALL = ['거름 대상', '거름 중간', '거름 개인', '거름 동료가 고침', '거름 동료가 지움', '거름 비밀 아랫글'].map(n)

      const html = await (await fetch(`${BASE}/w/${ws}`, { headers: { cookie: `nc_session=${session}` } })).text()
      check('★ 서버가 준 HTML 에 휴지통 페이지의 제목이 없다(수만 싣는다)', html.includes(n('거름 상위')) && !ALL.some((t) => html.includes(t)) && html.includes('휴지통'))
      const raw = await call(authed, 'GET', '/trash')
      const rawText = JSON.stringify(raw.body)
      check('★ 부모를 볼 수 없는 줄은 응답에도 자리가 없다', raw.status === 200 && !rawText.includes(n('비밀 상위')) && raw.body.entries.find((e) => e.id === secretChild)?.place === null, rawText.slice(0, 600))
      const bad = [await call(authed, 'GET', '/trash?x=1'), await call(authed, 'GET', '/trash?by=abc'), await call(authed, 'GET', '/trash?cursor=abc')].map((r) => r.status)
      check('모르는 매개변수 · 모양이 아닌 값은 400', bad.every((s) => s === 400), bad.join())

      // ── 창 · 줄 ──
      check('전제 — 화면이 서고 사이드바가 수를 말한다', (await goHome()) && (await evaluate(`document.querySelector('${TOGGLE}').textContent`)).includes('(6)'))
      check('★ 누르면 창이 뜨고 목록을 받는다', (await openPanel()) && (await listed(...ALL)), await titles())
      const placement = await evaluate(`(() => { const p = document.querySelector('${PANEL}').getBoundingClientRect(); const s = document.querySelector('[data-testid="sidebar-nav"]').getBoundingClientRect(); return { left: p.left, width: p.width, height: p.height, nav: s.right, view: innerHeight, role: document.querySelector('${PANEL}').getAttribute('role'), name: document.querySelector('${PANEL}').getAttribute('aria-label') } })()`)
      check('창은 사이드바 옆 · 폭 420 · 화면의 70% 까지 · 이름이 있는 대화 상자',
        placement.left >= placement.nav && Math.abs(placement.width - 420) < 1 && placement.height <= placement.view * 0.7 + 1 && placement.role === 'dialog' && placement.name === '휴지통', JSON.stringify(placement))
      check('★ 둘째 줄 — 원래 자리(마지막 두 단 · 휴지통 표시) · 지운 사람 · 언제',
        (await metaOf(target, 'place')) === `${n('거름 상위')} › ${n('거름 중간')} (휴지통)` && (await metaOf(removed, 'by')) === mateName && /방금|분 전/.test((await metaOf(target, 'when')) ?? ''),
        JSON.stringify({ place: await metaOf(target, 'place'), by: await metaOf(removed, 'by'), when: await metaOf(target, 'when') }))
      check('최상위는 구역 이름 · 부모를 볼 수 없으면 자리가 없다', (await metaOf(mine, 'place')) === '개인 페이지' && (await metaOf(secretChild, 'place')) === null)
      await shots('default')

      // ── 거르기 ──
      await pickMe('by')
      check('★ 지운 사람: 나', await listed(n('거름 대상'), n('거름 중간'), n('거름 개인'), n('거름 동료가 고침')), await titles())
      check('칩에 이름이 선다', (await evaluate(`document.querySelector('[data-testid="trash-filter-by"]').textContent`)).includes('지운 사람: 나'))
      await unpick('by')
      check('× 로 지우면 모두 돌아온다', await listed(...ALL), await titles())
      await pickMate('editor')
      check('★ 마지막 편집자 — 지우기 전에 고친 사람이다(지운 사람이 아니다)', await listed(n('거름 동료가 고침'), n('거름 비밀 아랫글')), await titles())
      await unpick('editor')
      await listed(...ALL)
      await pickPlace('private')
      check('★ 위치: 개인 페이지 — 내 것만', await listed(n('거름 개인')), await titles())
      await unpick('place')
      await listed(...ALL)
      await clickSelector('[data-testid="trash-filter-place"]')
      await appears('[data-testid="trash-place-option"][data-place="page"]')
      await clickSelector('[data-testid="trash-place-option"][data-place="page"]')
      await appears('[data-testid="trash-page-picker-input"]')
      await waitFor(`document.activeElement?.dataset.testid === 'trash-page-picker-input'`, 5000)
      await typeText(n('거름 상위'))
      await appears(`[data-testid="trash-page-picker-option"][data-page-id="${top}"]`)
      await clickSelector(`[data-testid="trash-page-picker-option"][data-page-id="${top}"]`)
      check('★ 위치: 어떤 페이지 안', await listed(n('거름 대상'), n('거름 중간'), n('거름 동료가 지움')), await titles())
      await pickMate('by')
      check('★ 거르기는 AND', await listed(n('거름 동료가 지움')), await titles())
      await shots('filtered')
      await pickMe('editor')
      check('셋을 함께', await listed(n('거름 동료가 지움')), await titles())
      await unpick('editor')
      await pickMate('editor')
      check('★ 거른 결과 0건 — 빈 휴지통과 다른 글', (await appears('[data-testid="trash-no-match"]')) && !(await has('[data-testid="trash-empty"]')))
      await shots('nomatch')
      await clickSelector('[data-testid="trash-filter-clear"]')
      check('★ "거르기 지우기"', (await listed(...ALL)) && !(await has('[data-testid="trash-filter-by-remove"]')), await titles())

      // ── 제목 검색 ──
      await clickSelector(SEARCH)
      const searchTop = () => evaluate(`document.querySelector('${SEARCH}').getBoundingClientRect().top`)
      const topBefore = await searchTop()
      await typeText('대상')
      check('★ 제목 검색', await listed(n('거름 대상')), await titles())
      const topAfter = await searchTop()
      check('★ 결과가 줄어도 검색칸은 움직이지 않는다(창의 높이가 고정)', Math.abs(topAfter - topBefore) < 1, JSON.stringify({ topBefore, topAfter }))
      await typeText('%')
      check('% 는 글자다', await appears('[data-testid="trash-no-match"]'))
      await clickSelector('[data-testid="trash-filter-clear"]')
      await listed(...ALL)

      // ── 열린 채 남이 지운다 ──
      const late = await pageOf(n('거름 나중'), { parentPageId: null }, asMate)
      check('전제 — 창은 열려 있다', (await has(PANEL)) && (await bin(late, asMate)) === 200)
      check('★ 열린 채 남이 지우면 늘어난다', await waitFor(`!!document.querySelector('${ENTRY}[data-trash-id="${late}"]') && document.querySelector('${TOGGLE}').textContent.includes('(7)')`, 30000), await titles())

      // ── 복원 · 닫기 ──
      await clickSelector(`${ENTRY}[data-trash-id="${mine}"] [data-testid="trash-restore"]`)
      check('★ 복원하면 줄이 사라지고 사이드바에 돌아온다',
        await waitFor(`!document.querySelector('${ENTRY}[data-trash-id="${mine}"]') && !!document.querySelector('[data-testid="sidebar-nav"] [data-menu-row="${mine}"]')`, 15000))
      check('결과를 말한다 · 창은 그대로다', await waitFor(`document.querySelector('${PANEL} [role="status"]')?.textContent === '복원했습니다.'`, 5000))
      await evaluate(`document.querySelector('${SEARCH}').focus()`)
      await key('Escape')
      check('★ Esc 는 닫고 여는 단추로', await waitFor(`!document.querySelector('${PANEL}') && document.activeElement === document.querySelector('${TOGGLE}')`, 5000))
      await openPanel()
      await appears(ENTRY)
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1200, y: 300, button: 'left', clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1200, y: 300, button: 'left', clickCount: 1 })
      check('★ 바깥을 누르면 닫는다', await waitFor(`!document.querySelector('${PANEL}')`, 5000))

      // ── 키보드만으로 ──
      await evaluate(`document.querySelector('${TOGGLE}').focus()`)
      await enter()
      check('키보드로 열면 검색칸이 받는다', await waitFor(`document.activeElement === document.querySelector('${SEARCH}') && !!document.querySelector('${SEARCH}')`, 8000))
      await key('Tab')
      await enter()
      check('칩에서 Enter — 사람 고르개의 찾기 칸', await waitFor(`document.activeElement?.dataset.testid === 'db-people-input'`, 8000))
      await key('Tab', SHIFT)
      await enter()
      check('★ 키보드만으로 거른다 — 포커스는 칩으로', (await waitFor(`document.activeElement?.dataset.testid === 'trash-filter-by' && document.activeElement.textContent.includes('나')`, 5000)))
      await enter()
      await waitFor(`document.activeElement?.dataset.testid === 'db-people-input'`, 8000)
      await key('Escape')
      check('Esc 는 고르개만 닫는다', await waitFor(`!document.querySelector('[data-testid="trash-picker"]') && !!document.querySelector('${PANEL}') && document.activeElement?.dataset.testid === 'trash-filter-by'`, 5000))
      await key('Escape')
      check('한 번 더 누르면 창을 닫는다', await waitFor(`!document.querySelector('${PANEL}') && document.activeElement === document.querySelector('${TOGGLE}')`, 5000))
      check('거르기는 닫았다 열어도 남는다', (await openPanel()) && (await appears('[data-testid="trash-filter-by-remove"]')))
      await unpick('by')

      // ── 50줄 넘게 ──
      await dbQuery(
        `WITH n AS (SELECT gen_random_uuid() AS id, g FROM generate_series(1, 55) g)
           INSERT INTO block (id, workspace_id, type, parent_type, parent_id, ancestor_path, perm_scope_id, order_key, properties, created_by, created_at, last_edited_by, last_edited_at,
                              lifecycle, trashed_at, trashed_by, trash_root_id, purge_after)
           SELECT n.id, p.workspace_id, 'page', p.parent_type, p.parent_id, '{}', p.perm_scope_id, 'zz' || lpad(n.g::text, 4, '0'),
                  jsonb_build_object('title', jsonb_build_array(jsonb_build_object('type', 'text', 'plain_text', '묶음 ' || n.g))),
                  p.created_by, now(), p.created_by, now(), 'trashed', now() - interval '1 day' - n.g * interval '1 second', p.created_by, n.id, now() + interval '20 days'
             FROM n CROSS JOIN block p WHERE p.id = $1`,
        [top],
      )
      await goHome()
      await openPanel()
      const count = (want) => waitFor(`document.querySelectorAll('${ENTRY}').length === ${want}`, 10000)
      check('★ 한 번에 50줄 + "더 보기"', (await count(50)) && (await has('[data-testid="trash-more"]')))
      await clickSelector('[data-testid="trash-more"]')
      check('★ "더 보기" — 남은 것이 이어진다(겹치지 않는다)',
        (await count(61)) && !(await has('[data-testid="trash-more"]')) && (await evaluate(`new Set([...document.querySelectorAll('${ENTRY}')].map((e) => e.dataset.trashId)).size`)) === 61)

      // ── 영구 삭제 · 받지 못했을 때 ──
      const doomed = edited
      await evaluate(`window.__asked = []; window.confirm = (text) => { window.__asked.push(text); return window.__asked.length > 1 }`)
      await clickSelector(`${ENTRY}[data-trash-id="${doomed}"] [data-testid="trash-purge"]`)
      await sleep(500)
      check('영구 삭제는 묻는다 — "아니오" 면 그대로', (await evaluate('window.__asked.length')) === 1 && (await count(61)))
      await clickSelector(`${ENTRY}[data-trash-id="${doomed}"] [data-testid="trash-purge"]`)
      check('★ 영구 삭제하면 그 줄만 사라지고 보던 만큼 남는다 · 사이드바의 수도 준다',
        (await count(60)) && !(await has(`${ENTRY}[data-trash-id="${doomed}"]`)) && (await waitFor(`document.querySelector('${TOGGLE}').textContent.includes('(60)')`, 15000)),
        await evaluate(`JSON.stringify([document.querySelector('${TOGGLE}').textContent, document.querySelectorAll('${ENTRY}').length, document.querySelector('${PANEL} [role="status"]')?.textContent, window.__asked])`))
      await evaluate(`(() => { const real = window.fetch; window.__back = () => { window.fetch = real }
          window.fetch = (input, init) => (String(input).includes('/trash?q=') ? Promise.reject(new TypeError('끊김')) : real(input, init)) })()`)
      await evaluate(`document.querySelector('${SEARCH}').focus()`)
      await typeText('묶음 1')
      check('★ 받지 못하면 그렇다고 말하고 "다시 시도" 를 준다', await appears('[data-testid="trash-error"]'))
      await evaluate('window.__back()')
      await clickSelector('[data-testid="trash-retry"]')
      check('★ 다시 시도하면 결과가 선다', (await waitFor(`!document.querySelector('[data-testid="trash-error"]') && document.querySelectorAll('${ENTRY}').length > 0
          && [...document.querySelectorAll('${ENTRY} p:first-child')].every((p) => p.textContent.includes('묶음 1'))`, 10000)), await titles())

      // ── 375px ──
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await goHome().catch(() => undefined)
      await appears('[data-testid="sidebar-drawer-toggle"]')
      await clickSelector('[data-testid="sidebar-drawer-toggle"]')
      await waitSteady(TOGGLE, 10000)
      await openPanel()
      await appears(ENTRY)
      const narrow = await evaluate(`(() => { const p = document.querySelector('${PANEL}').getBoundingClientRect(); const r = document.querySelector('${ENTRY} [data-testid="trash-purge"]').getBoundingClientRect(); return { left: p.left, width: p.width, right: r.right, scroll: document.querySelector('${PANEL} [data-testid="trash-results"]').scrollWidth - document.querySelector('${PANEL} [data-testid="trash-results"]').clientWidth } })()`)
      check('★ 375px — 화면 폭 · 단추가 화면 안 · 가로로 넘치지 않는다', narrow.left === 0 && narrow.width === 375 && narrow.right <= 375 && narrow.scroll <= 0, JSON.stringify(narrow))
      await shots('375')
    } finally {
      await setDark(false).catch(() => undefined)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => undefined)
      await send('Page.navigate', { url: 'about:blank' }).catch(() => undefined)
      await fetch(`${BASE}/api/workspaces/${ws}`, { method: 'DELETE', headers: authed, body: JSON.stringify({ confirmName: wsName }) }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
