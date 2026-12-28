import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, click, clickSelector, createUser, ctx, databaseRef, evaluate, gap, joinAs, json, key, move, para, photos,
    press, rect, release, saveBody, sectionIf, sectionThrew, send, session, snap, textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('본문 안의 데이터베이스를 페이지 폭 전체로 (FW-1 · F-04-14)')) { try {
    // 정본 §3.5 [보강 FW-1]. 본문 안의 데이터베이스 하나를 그 블록의 ⋮⋮ 메뉴에서 "전체 폭"으로 켜면 맨 위 줄의 그 블록만 화면의 본문이 쓸 수 있는 폭 전체로 나온다(양옆 여백만) —
    // CSS(cqw)가 따라가므로 사이드바를 접고 펴도 맞고, 컬럼 · 토글 안에서는 부모 폭이며, 페이지가 이미 "전체 폭"이면 같은 폭이다. 자기 데이터를 스스로 만든다(API) —
    // E2E_ONLY 로 홀로 돈다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만 찍는다.
    const stamp = Date.now()
    const until = async (read, ok, ms = 10000) => {
      let value = null
      for (let t = 0; t < ms; t += 200) {
        value = await read()
        if (ok(value)) return { ok: true, value }
        await sleep(200)
      }
      return { ok: false, value }
    }
    const column = (children) => ({ id: randomUUID(), type: 'column', title: [], properties: {}, format: {}, children })
    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const { publishPage } = await import(new URL('../../../src/lib/publish/public-link.ts', import.meta.url).href)
    /** 페이지 밑의 인라인 데이터베이스 — 제목 · 수량 · 덧붙인 숫자 열 `extra` 개(열이 많은 표) · `stages` 가 있으면 상태 열과 그 보드 뷰. */
    const inlineDb = async (pageOf, name, titles, { extra = 0, stages = null } = {}) => {
      const made = (await api('POST', `/pages/${pageOf}/databases`, { name })).body.database
      const prop = async (label, type) => (await api('POST', `/data-sources/${made.dataSourceId}/properties`, { name: label, type })).body.property.id
      const qty = await prop('수량', 'number')
      const more = []
      for (let i = 0; i < extra; i += 1) more.push(await prop(`덧붙인 열 ${i + 1}`, 'number'))
      const stage = stages === null ? null : await prop('상태', 'status')
      const props = (await api('GET', `/data-sources/${made.dataSourceId}/properties`)).body.schema.properties
      const opt = stage === null ? {} : Object.fromEntries(props.find((p) => p.id === stage).options.map((o) => [o.name, o.id]))
      const db = { id: made.id, view: made.defaultViewId, qty, stage, opt, board: null, title: props.find((p) => p.type === 'title').id, rows: {} }
      for (const [i, text] of titles.entries()) {
        const cells = [{ propertyId: db.title, value: { type: 'title', title: [textRun(text)] } }, { propertyId: qty, value: { type: 'number', number: i + 1 } }]
        for (const [j, id] of more.entries()) cells.push({ propertyId: id, value: { type: 'number', number: (i + 1) * (j + 2) } })
        if (stage !== null) cells.push({ propertyId: stage, value: { type: 'status', status: { id: opt[stages[i % stages.length]] } } })
        db.rows[text] = (await api('POST', `/views/${db.view}/rows`, { cells })).body.row.id
      }
      if (stage !== null) db.board = (await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '보드', groupBy: { property_id: stage } })).body.view.id
      return db
    }
    const setWide = (db, on) => api('PATCH', `/databases/${db.id}`, { fullWidth: on })
    const savedWide = async (db) => (await api('GET', `/databases/${db.id}/screen`)).body?.fullWidth
    const OUT = '[data-frame="page"]'
    const PEEK = '[data-testid="row-peek"]'
    const BLOCK = (id) => `.blk-editor [data-block-id="${id}"]`
    const READY = (db) => `document.querySelector('${BLOCK(db.id)} .blk-database-preview')?.dataset.state === 'ready'`
    const here = (page) => `/w/${workspaceId}/${page}`
    /** 그 표 블록과 옆 문단의 자리 — 본문 칸의 틀(scope) 기준. */
    const MEASURE = (dbId, paraId) => `(() => {
        const scope = document.querySelector('[data-wide-scope]')
        const box = document.querySelector('${BLOCK(dbId)}')
        const para = document.querySelector('${BLOCK(paraId)}')
        if (!scope || !box || !para) return null
        const s = scope.getBoundingClientRect()
        const b = box.getBoundingClientRect()
        const p = para.getBoundingClientRect()
        const root = document.documentElement
        return { scopeL: s.left, scopeW: s.width, boxL: b.left, boxW: b.width, boxR: b.right, paraL: p.left, paraW: p.width, mark: box.firstElementChild?.hasAttribute('data-wide') === true, over: root.scrollWidth > root.clientWidth }
      })()`
    const measure = (db, paraId) => evaluate(MEASURE(db.id, paraId))
    const near = (a, b) => Math.abs(a - b) <= 1.5
    /** 켜졌다 — 본문 틀의 폭에서 양옆 60px 만 남기고 · 가로로 넘치지 않는다. */
    const isWide = (m) => m !== null && m.mark && near(m.boxW, m.scopeW - 120) && near(m.boxL, m.scopeL + 60) && !m.over
    /** 꺼졌다 — 옆 문단과 같은 폭 · 같은 왼쪽 끝. */
    const isNarrow = (m) => m !== null && !m.mark && near(m.boxW, m.paraW) && near(m.boxL, m.paraL) && !m.over
    const widthIs = (db, paraId, test, ms = 10000) => until(() => measure(db, paraId), test, ms)
    const openPage = async (page, db) => {
      await send('Page.navigate', { url: `${BASE}${here(page)}` })
      await waitFor(`document.querySelector('${OUT} .blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      return waitFor(READY(db), 15000)
    }
    const openReadOnly = async (page, db) => {
      await send('Page.navigate', { url: `${BASE}${here(page)}` })
      await waitFor(`!!document.querySelector('${OUT} .blk-editor')`, 15000)
      return waitFor(READY(db), 15000)
    }
    const viewport = (width, height = 900) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    const toggleSidebar = () => evaluate(`window.dispatchEvent(new Event('nc:toggle-sidebar'))`)
    /** 블록에 포인터를 올려 핸들을 세운다 — 핸들의 `+` · `⋮⋮` 자리와 맨 위에 선 것(덮이지 않았나). */
    const hoverHandle = async (db) => {
      // 편집기가 협업 연결을 받아 다시 서는 동안은 블록이 잠깐 없다 — 서기를 기다린 뒤 굴린다
      await waitFor(`!!document.querySelector('${BLOCK(db.id)}') && ${READY(db)}`, 10000)
      await evaluate(`document.querySelector('${BLOCK(db.id)}')?.scrollIntoView({ block: 'center' })`)
      await waitFor(`(() => { const e = document.querySelector('${BLOCK(db.id)}'); return !!e && e.getBoundingClientRect().width > 0 })()`, 5000)
      const b = await rect(BLOCK(db.id))
      if (b === null) return null
      const r = b
      await move(r.x + Math.min(r.w / 2, 400), r.y + 12)
      await move(r.x + Math.min(r.w / 2, 400) + 3, r.y + 14)
      const up = await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 5000)
      return up && b !== null ? evaluate(`(() => {
          const spot = (sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { x: r.x, y: r.y, w: r.width, h: r.height, top: !!hit && (hit === e || e.contains(hit)) } }
          const scope = document.querySelector('[data-wide-scope]')
          return { grip: spot('.blk-gutter-grip'), plus: spot('.blk-gutter-button:not(.blk-gutter-grip)'), scopeL: scope ? scope.getBoundingClientRect().left : 0, vw: document.documentElement.clientWidth }
        })()`) : null
    }
    const openMenu = async (db) => {
      const h = await hoverHandle(db)
      if (h === null || h.grip === null) return null
      await click(h.grip.x + h.grip.w / 2, h.grip.y + h.grip.h / 2)
      const up = await waitFor(`!!document.querySelector('[role="menu"][aria-label="블록 메뉴"]')`, 5000)
      return up ? h : null
    }
    const ITEM = '[data-testid="block-menu-db-full-width"]'
    const menuShape = () => evaluate(`(() => {
        const m = document.querySelector('[role="menu"][aria-label="블록 메뉴"]')
        if (!m) return null
        const r = m.getBoundingClientRect()
        const item = document.querySelector('${ITEM}')
        return { inside: r.left >= 0 && r.right <= document.documentElement.clientWidth && r.top >= 0 && r.bottom <= innerHeight, item: item ? { label: item.textContent.trim(), checked: item.getAttribute('aria-checked'), role: item.getAttribute('role') } : null, labels: [...m.querySelectorAll('[role^="menuitem"]')].map((e) => e.textContent.trim().slice(0, 8)) }
      })()`)
    const closeMenu = async () => {
      await key('Escape')
      await waitFor(`!document.querySelector('[role="menu"][aria-label="블록 메뉴"]')`, 3000)
    }

    const page = (await api('POST', '/pages', { title: `폭 ${stamp}`, privateTop: true })).body.page.id
    const first = para('폭 앞 문단')
    const after = para('폭 뒤 문단')
    const wide = await inlineDb(page, '넓은 표', ['가 1', '가 2', '가 3'], { extra: 8 })
    await saveBody(page, { blocks: [first, databaseRef(wide), after, ...gap(10, '뒤')] })
    const mate = await joinAs(workspaceId, await createUser(`폭 편집자 ${stamp}`), 'member')
    const reader = await joinAs(workspaceId, await createUser(`폭 독자 ${stamp}`), 'member')
    // 쪽의 표에는 edit_content 가 없다(데이터베이스의 표에만 있다) — 내용만 고치는 사람은 데이터베이스에 준다
    await aclMod.grantAccess(ctx, page, { type: 'user', id: mate.userId }, 'view')
    await aclMod.grantAccess(ctx, wide.id, { type: 'user', id: mate.userId }, 'edit_content')
    await aclMod.grantAccess(ctx, page, { type: 'user', id: reader.userId }, 'view')
    const extras = []
    try {
      await viewport(1280)

      // ── ① 켜고 끄기 · 새로고침 ──
      await openPage(page, wide)
      const off = await measure(wide, first.id)
      check('전제 — 꺼진 표는 본문 칸(720px)과 같은 폭이고 가로로 넘치지 않는다', isNarrow(off) && near(off.paraW, 720), JSON.stringify(off))
      const patched = await setWide(wide, true)
      check('PATCH {fullWidth: true} — 200 · 그 데이터베이스의 값으로 돌아온다', patched.status === 200 && patched.body?.database?.fullWidth === true && (await savedWide(wide)) === true, JSON.stringify(patched))
      await openPage(page, wide)
      const on = await widthIs(wide, first.id, isWide)
      const beside = await measure(wide, after.id)
      check('★ 켜고 새로고침해도 그 블록만 화면의 본문 폭 전체로 나온다(양옆 60px) — 옆 문단은 720px 그대로 · 본문은 가로로 넘치지 않는다',
        on.ok && beside !== null && near(beside.paraW, 720) && near(on.value.paraW, 720), JSON.stringify({ on: on.value, beside }))
      const turnedOff = await setWide(wide, false)
      await openPage(page, wide)
      const back = await widthIs(wide, first.id, isNarrow)
      check('★ 끄면 돌아온다 — 새로고침해도', turnedOff.status === 200 && back.ok, JSON.stringify({ turnedOff: turnedOff.status, back: back.value }))

      // ── ② 값의 모양 ──
      const bad = []
      for (const value of ['true', 1, null, {}]) bad.push((await api('PATCH', `/databases/${wide.id}`, { fullWidth: value })).status)
      check('★ true · false 가 아닌 값은 400 — 아무것도 쓰지 않는다', bad.every((s) => s === 400) && (await savedWide(wide)) === false, JSON.stringify(bad))

      // ── ③ 사이드바 — CSS 만으로 따라간다 ──
      await setWide(wide, true)
      await openPage(page, wide)
      const open = await widthIs(wide, first.id, isWide)
      await toggleSidebar()
      const folded = await widthIs(wide, first.id, (m) => m !== null && isWide(m) && m.scopeW > open.value.scopeW + 100)
      await toggleSidebar()
      const unfolded = await widthIs(wide, first.id, (m) => m !== null && isWide(m) && near(m.scopeW, open.value.scopeW))
      check('★ 사이드바를 접으면 따라 넓어지고 펴면 따라 좁아진다 — 어느 때나 틀의 폭에서 양옆 60px 만 남는다',
        open.ok && folded.ok && unfolded.ok, JSON.stringify({ open: open.value, folded: folded.value, unfolded: unfolded.value }))

      // ── ④ 컬럼 · 토글 안은 부모 폭 ──
      const nest = (await api('POST', '/pages', { title: `폭 안긴 ${stamp}`, privateTop: true })).body.page.id
      extras.push(nest)
      const inColumn = await inlineDb(nest, '컬럼 안의 표', ['컬 1'], { extra: 8 })
      const inToggle = await inlineDb(nest, '토글 안의 표', ['토 1'], { extra: 8 })
      const nestFirst = para('안긴 앞 문단')
      await saveBody(nest, {
        blocks: [
          nestFirst,
          { id: randomUUID(), type: 'column_list', title: [], properties: {}, format: {}, children: [column([databaseRef(inColumn)]), column([para('컬럼 옆 문단')])] },
          { id: randomUUID(), type: 'toggle', title: [textRun('토글')], properties: {}, format: {}, children: [databaseRef(inToggle)] },
          ...gap(6, '안긴 뒤'),
        ],
      })
      await setWide(inColumn, true)
      await setWide(inToggle, true)
      await openPage(nest, inColumn)
      await waitFor(READY(inToggle), 15000)
      const parentFit = (db) => evaluate(`(() => {
          const box = document.querySelector('${BLOCK(db.id)}')
          const parent = box.parentElement.closest('.blk-container')
          const p = parent.getBoundingClientRect()
          const b = box.getBoundingClientRect()
          const para = document.querySelector('${BLOCK(nestFirst.id)}').getBoundingClientRect()
          return { mark: box.firstElementChild.hasAttribute('data-wide'), boxL: b.left, boxR: b.right, boxW: b.width, parentL: p.left, parentR: p.right, mainW: para.width }
        })()`)
      const col = await until(() => parentFit(inColumn), (m) => m.mark)
      const tog = await until(() => parentFit(inToggle), (m) => m.mark)
      const within = (m) => m.boxL >= m.parentL - 1 && m.boxR <= m.parentR + 1 && m.boxW < m.mainW
      check('★ 컬럼 안의 표는 켜져 있어도 넓어지지 않는다 — 컬럼(부모) 폭 안에 든다', col.ok && within(col.value), JSON.stringify(col.value))
      check('★ 토글 안의 표도 부모 폭 그대로다', tog.ok && tog.value.boxL >= tog.value.parentL - 1 && tog.value.boxR <= tog.value.parentR + 1 && tog.value.boxW < tog.value.mainW, JSON.stringify(tog.value))

      // ── ⑤ 페이지가 이미 "전체 폭" ──
      await openPage(page, wide)
      const single = await widthIs(wide, first.id, isWide)
      await api('PATCH', `/pages/${page}`, { appearance: { fullWidth: true } })
      await openPage(page, wide)
      const both = await widthIs(wide, first.id, (m) => isWide(m) && near(m.paraW, m.scopeW - 120))
      check('★ 페이지 "전체 폭"과 함께 켜도 같은 폭이다 — 두 번 넓어지지 않는다(옆 문단도 그 폭)',
        single.ok && both.ok && near(both.value.boxW, single.value.boxW) && near(both.value.boxL, single.value.boxL), JSON.stringify({ single: single.value, both: both.value }))
      await api('PATCH', `/pages/${page}`, { appearance: { fullWidth: false } })

      // ── ⑥ 손잡이 · 메뉴 ──
      await setWide(wide, false)
      await openPage(page, wide)
      await widthIs(wide, first.id, isNarrow)
      // 꺼진 블록의 손잡이 — 자리를 기억한다(켠 뒤와 견준다)
      const narrowHandle = await hoverHandle(wide)
      await setWide(wide, true)
      await openPage(page, wide)
      await widthIs(wide, first.id, isWide)
      const handle = await hoverHandle(wide)
      const seats = handle !== null && handle.grip !== null && handle.plus !== null
      const seen = seats && [handle.grip, handle.plus].every((h) => h.x >= 0 && h.x + h.w <= handle.vw && h.x >= handle.scopeL - 1 && h.top)
      check('★ 켠 블록의 손잡이(+ · ⋮⋮)가 화면 안 · 본문 칸의 왼쪽 끝 안(사이드바 위가 아니다)에 있고 어느 것에도 덮이지 않는다',
        seen && narrowHandle !== null, JSON.stringify({ handle, narrowHandle }))
      await closeMenu().catch(() => undefined)
      const menu = await openMenu(wide)
      const shape = await menuShape()
      const frame = await evaluate(`(() => {
          const sel = document.querySelector('${BLOCK(wide.id)}')
          const m = ${MEASURE(wide.id, first.id)}
          const r = sel.getBoundingClientRect()
          return { picked: sel.classList.contains('blk-selected'), bg: getComputedStyle(sel).backgroundColor, boxL: r.left, boxW: r.width, wideL: m.scopeL + 60, wideW: m.scopeW - 120 }
        })()`)
      check('★ ⋮⋮ 를 누르면 메뉴가 서고 "전체 폭"(켜짐 표시)이 있다 — 메뉴는 화면 안 · 고른 블록의 파란 바탕이 편 폭을 따른다',
        menu !== null && shape !== null && shape.inside && shape.item?.label === '전체 폭' && shape.item.checked === 'true' && shape.item.role === 'menuitemcheckbox'
          && frame.picked && frame.bg !== 'rgba(0, 0, 0, 0)' && near(frame.boxL, frame.wideL) && near(frame.boxW, frame.wideW),
        JSON.stringify({ menu, shape, frame }))
      // 끄기 — 곧바로 따라온다(낙관적) · 서버에도 쓴다
      await clickSelector(ITEM)
      const turned = await widthIs(wide, first.id, isNarrow, 4000)
      const stored = await until(() => savedWide(wide), (v) => v === false)
      check('★ 메뉴에서 끄면 그 화면이 곧바로 좁아지고 서버에도 쓴다', turned.ok && stored.ok, JSON.stringify({ turned: turned.value, stored: stored.value }))
      await openMenu(wide)
      const offShape = await menuShape()
      await clickSelector(ITEM)
      const turnedOn = await widthIs(wide, first.id, isWide, 4000)
      const storedOn = await until(() => savedWide(wide), (v) => v === true)
      check('★ 꺼진 표시에서 다시 켜면 넓어진다 — 항목은 같은 말 · 꺼진 때는 표시가 없다',
        offShape?.item?.label === '전체 폭' && offShape.item.checked === 'false' && turnedOn.ok && storedOn.ok, JSON.stringify({ offShape, turnedOn: turnedOn.value, storedOn: storedOn.value }))

      // 손잡이로 고른 블록의 안을 누르면 풀린다 — 브라우저의 선택이 블록을 통째로 덮어 포커스만 보던 코드는 타지 않았다(README 의 시연을 찍다가 찾았다)
      const PICKED = `document.querySelector('${BLOCK(wide.id)}').classList.contains('blk-selected')`
      const pickByHandle = async () => {
        await openMenu(wide)
        await key('Escape')
        return waitFor(`${PICKED} && document.activeElement?.classList.contains('ProseMirror') === true`, 3000)
      }
      const pickedBefore = await pickByHandle()
      await clickSelector(`${BLOCK(wide.id)} [data-testid="db-view-tab"]`)
      const freed = await waitFor(`!(${PICKED}) && document.activeElement?.dataset?.testid === 'db-view-tab'`, 3000)
      check('★ 손잡이로 고른 블록의 안을 누르면 파란 바탕이 풀리고 포커스가 누른 것으로 간다', pickedBefore && freed, JSON.stringify({ pickedBefore, picked: await evaluate(PICKED), active: await evaluate(`document.activeElement?.dataset?.testid ?? document.activeElement?.className ?? null`) }))
      // 지키는 검사다 — 고치기 전에도 블록은 남았다(되돌려 확인했다). 푸는 곳을 바꿔도 이어 친 글이 블록을 건드리면 안 된다
      const again = await pickByHandle()
      await clickSelector(`${BLOCK(wide.id)} [data-testid="inline-db-name"], ${BLOCK(wide.id)} .blk-inline-db`)
      await typeText('가')
      await sleep(300)
      check('손잡이로 고른 블록 안을 누르고 글을 쳐도 데이터베이스 블록은 남는다', again && (await evaluate(`!!document.querySelector('${BLOCK(wide.id)} .blk-database-ref')`)) === true, JSON.stringify({ again }))

      // 끌기의 놓는 자리 선 — 편 블록의 왼쪽에서 오른쪽 끝까지
      await send('Page.navigate', { url: `${BASE}${here(page)}` })
      await waitFor(`document.querySelector('${OUT} .blk-editor')?.getAttribute('contenteditable') === 'true' && ${READY(wide)}`, 15000)
      await widthIs(wide, first.id, isWide)
      await evaluate(`document.querySelector('${BLOCK(first.id)}').scrollIntoView({ block: 'start' })`)
      const para1 = await rect(`${BLOCK(first.id)} > *:first-child`)
      await move(para1.x + 40, para1.y + para1.h / 2)
      await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 5000)
      const grab = await rect('.blk-gutter-grip')
      const target = await rect(`${BLOCK(wide.id)} > *:first-child`)
      await move(grab.x + grab.w / 2, grab.y + grab.h / 2)
      await press(grab.x + grab.w / 2, grab.y + grab.h / 2)
      await move(grab.x + grab.w / 2 + 6, grab.y + grab.h / 2 + 12, true)
      await move(target.x + target.w / 2, target.y + target.h - 6, true)
      await waitFor(`!!document.querySelector('.blk-drop-guide')`, 3000)
      const guide = await rect('.blk-drop-guide')
      const scopeNow = await measure(wide, first.id)
      await release(target.x + target.w / 2, target.y + target.h - 6)
      await key('Escape')
      check('★ 끌 때의 놓는 자리 선이 편 블록의 왼쪽 끝에서 오른쪽 끝까지 이어진다',
        guide !== null && scopeNow !== null && near(guide.x, scopeNow.boxL) && near(guide.x + guide.w, scopeNow.boxR), JSON.stringify({ guide, box: scopeNow && { l: scopeNow.boxL, r: scopeNow.boxR } }))
      // 끌어 놓았으면 본문이 바뀐다 — 처음대로 되돌린다
      await saveBody(page, { blocks: [first, databaseRef(wide), after, ...gap(10, '뒤')] })

      // ── ⑦ 막힌 사람 · 잠김 · 저장 실패 ──
      await openPage(page, wide)
      await widthIs(wide, first.id, isWide)
      await openMenu(wide)
      // 메뉴가 선 뒤에 남이 잠근다 — 누르면 서버가 거부하고 화면이 되돌아온다
      const lockedByOther = await api('PUT', `/databases/${wide.id}/lock`)
      await clickSelector(ITEM)
      const reverted = await widthIs(wide, first.id, isWide, 4000)
      const said = await waitFor(`document.querySelector('[data-testid="inline-db-width-failed"]')?.textContent.includes('전체 폭을 바꾸지 못했습니다') === true`, 5000)
      check('★ 저장이 거부되면(남이 잠갔다) 화면이 앞의 폭으로 되돌아오고 말해 준다 — 서버 값은 그대로',
        lockedByOther.status < 300 && reverted.ok && said && (await savedWide(wide)) === true, JSON.stringify({ lockedByOther: lockedByOther.status, reverted: reverted.value, said }))
      await openPage(page, wide)
      await widthIs(wide, first.id, isWide)
      await openMenu(wide)
      const lockedShape = await menuShape()
      await closeMenu().catch(() => undefined)
      const lockedPatch = await api('PATCH', `/databases/${wide.id}`, { fullWidth: false })
      await api('DELETE', `/databases/${wide.id}/lock`)
      check('★ 잠긴 데이터베이스에는 항목이 서지 않는다(메뉴의 다른 항목은 그대로) — 라우트도 409', lockedShape !== null && lockedShape.item === null && lockedShape.labels.length > 3 && lockedPatch.status === 409, JSON.stringify({ lockedShape, status: lockedPatch.status }))

      await browseAs(mate.token)
      await openPage(page, wide)
      const mateWide = await widthIs(wide, first.id, isWide)
      await openMenu(wide)
      const mateShape = await menuShape()
      await closeMenu().catch(() => undefined)
      const matePatch = await api('PATCH', `/databases/${wide.id}`, { fullWidth: false }, { ...json, cookie: `nc_session=${mate.token}` })
      check('★ 내용만 고치는 사람에게는 항목이 서지 않는다 — 폭은 그대로 보이고 · 라우트는 403',
        mateWide.ok && (mateShape === null || mateShape.item === null) && matePatch.status === 403, JSON.stringify({ mateShape, status: matePatch.status }))
      await browseAs(reader.token)
      await openReadOnly(page, wide)
      const readerWide = await widthIs(wide, first.id, isWide)
      await waitFor(`!!document.querySelector('${BLOCK(wide.id)}')`, 10000)
      const readerBlock = await rect(BLOCK(wide.id))
      await move(readerBlock.x + 200, readerBlock.y + 14)
      await sleep(300)
      const noHandle = await evaluate(`!document.querySelector('.blk-gutter')`)
      const readerPatch = await api('PATCH', `/databases/${wide.id}`, { fullWidth: false }, { ...json, cookie: `nc_session=${reader.token}` })
      check('★ 볼 수만 있는 사람에게도 폭은 보이고 손잡이 · 메뉴는 없다 — 라우트는 403', readerWide.ok && noHandle && readerPatch.status === 403, JSON.stringify({ noHandle, status: readerPatch.status }))
      await browseAs(session)

      // ── ⑧ 옆 창 안 ──
      const rowHost = (await api('POST', '/pages', { title: `폭 피크 ${stamp}`, privateTop: true })).body.page.id
      extras.push(rowHost)
      const rowsDb = await inlineDb(rowHost, '피크의 표', ['피 1', '피 2'])
      const inner = await inlineDb(rowsDb.rows['피 1'], '속 표', ['속 1', '속 2'], { extra: 8 })
      const deep = para('피크 안의 문단')
      await saveBody(rowHost, { blocks: [para('피크 바깥'), databaseRef(rowsDb), ...gap(6, '피크 뒤')] })
      await saveBody(rowsDb.rows['피 1'], { blocks: [deep, databaseRef(inner)] })
      await setWide(inner, true)
      await viewport(1900)
      await send('Page.navigate', { url: `${BASE}${here(rowHost)}?peek=${rowsDb.rows['피 1']}` })
      await waitFor(`!!document.querySelector('${PEEK} [data-frame-page="${rowsDb.rows['피 1']}"]') && document.querySelector('${PEEK} .blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
      await waitFor(`document.querySelector('${PEEK} ${BLOCK(inner.id)} .blk-database-preview')?.dataset.state === 'ready'`, 15000)
      const inPeek = await evaluate(`(() => {
          const peek = document.querySelector('${PEEK}').getBoundingClientRect()
          const box = document.querySelector('${PEEK} ${BLOCK(inner.id)}')
          const para = document.querySelector('${PEEK} ${BLOCK(deep.id)}').getBoundingClientRect()
          const b = box.getBoundingClientRect()
          return { peekL: peek.left, peekR: peek.right, boxL: b.left, boxR: b.right, boxW: b.width, paraW: para.width, mark: box.firstElementChild.hasAttribute('data-wide'), scope: !!document.querySelector('${PEEK} [data-wide-scope]') }
        })()`)
      check('★ 옆 창 안의 표는 창을 넘지 않는다 — 창의 폭에서 여백만 남은 문단과 같은 폭이다',
        inPeek.boxL >= inPeek.peekL - 1 && inPeek.boxR <= inPeek.peekR + 1 && near(inPeek.boxW, inPeek.paraW) && !inPeek.mark && !inPeek.scope, JSON.stringify(inPeek))
      await viewport(1280)

      // ── ⑨ 폭 390 ──
      await viewport(390, 800)
      await openPage(page, wide)
      const phone = await widthIs(wide, first.id, (m) => m !== null && m.mark && near(m.boxW, m.paraW) && near(m.boxL, m.paraL) && !m.over)
      check('★ 폭 390 에서는 지금과 같다 — 옆 문단과 같은 폭 · 가로로 넘치지 않는다', phone.ok, JSON.stringify(phone.value))
      await viewport(1280)

      // ── ⑩ 남의 변경 — 다시 들 때 읽는다 ──
      const far = (await api('POST', '/pages', { title: `폭 먼 표 ${stamp}`, privateTop: true })).body.page.id
      extras.push(far)
      const top = await inlineDb(far, '위의 표', ['위 1'])
      const down = await inlineDb(far, '아래의 표', ['아 1', '아 2'])
      const farFirst = para('먼 앞 문단')
      await saveBody(far, { blocks: [farFirst, databaseRef(top), ...gap(40, '먼 사이'), databaseRef(down), ...gap(40, '먼 뒤')] })
      await openPage(far, top)
      await evaluate(`document.querySelector('${BLOCK(down.id)}').scrollIntoView({ block: 'center' })`)
      await waitFor(READY(down), 15000)
      const seenNarrow = await widthIs(down, farFirst.id, isNarrow)
      await evaluate(`scrollTo(0, 0)`)
      await sleep(600)
      await setWide(down, true)
      // 마지막으로 읽은 지 15초가 지나야 다시 든 표가 다시 읽는다
      await sleep(16000)
      await evaluate(`document.querySelector('${BLOCK(down.id)}').scrollIntoView({ block: 'center' })`)
      const followed = await widthIs(down, farFirst.id, isWide, 12000)
      check('★ 다른 사람이 바꾼 폭은 그 표가 다시 화면에 들 때 따라온다(이름 · 아이콘 · 잠금이 바뀔 때와 같은 길)', seenNarrow.ok && followed.ok, JSON.stringify({ seenNarrow: seenNarrow.value, followed: followed.value }))

      // ── ⑪ 공개 화면 ──
      const published = await publishPage(ctx, page)
      const token = published.ok ? published.value.token : null
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      await waitFor(`!!document.querySelector('[data-testid="public-inline-database"]')`, 15000)
      const pub = await evaluate(`(() => {
          const scope = document.querySelector('.pub-scope').getBoundingClientRect()
          const box = document.querySelector('[data-testid="public-inline-database"]')
          const b = box.getBoundingClientRect()
          const root = document.documentElement
          return { scopeW: scope.width, boxL: b.left, boxW: b.width, mark: box.hasAttribute('data-wide'), over: root.scrollWidth > root.clientWidth, text: document.querySelector('.pub-body > p, .pub-body > .pub-block')?.getBoundingClientRect().width ?? 0 }
        })()`)
      check('★ 공개 화면도 같은 폭이다 — 켠 표는 화면 폭에서 양옆 24px 만 남기고 가로로 넘치지 않는다',
        token !== null && pub.mark && near(pub.boxW, pub.scopeW - 48) && near(pub.boxL, 24) && !pub.over && pub.text < pub.boxW, JSON.stringify(pub))
      await send('Page.navigate', { url: `${BASE}${here(page)}` })

      // ── 사진 ── (E2E_PHOTOS 가 주어졌을 때만)
      if (photos !== '') {
        const board = await inlineDb(page, '넓은 보드', ['보 1', '보 2', '보 3', '보 4'], { stages: ['시작 전', '진행 중', '완료'] })
        await setWide(board, true)
        await saveBody(page, { blocks: [first, databaseRef(wide), para('두 표 사이'), databaseRef(board), after, ...gap(10, '뒤')] })
        for (const width of [1280, 1680, 390]) {
          await viewport(width, 900)
          await openPage(page, wide)
          await evaluate(`document.querySelector('${BLOCK(first.id)}').scrollIntoView({ block: 'start' })`)
          await snap(`fw1-table-${width}.png`)
          await waitFor(READY(board), 15000)
          await clickSelector(`${BLOCK(board.id)} [data-testid="db-view-tab"][data-view-id="${board.board}"]`)
          await waitFor(`!!document.querySelector('${BLOCK(board.id)} [data-testid="db-board"]')`, 15000)
          await evaluate(`document.querySelector('${BLOCK(board.id)}').scrollIntoView({ block: 'start' })`)
          await snap(`fw1-board-${width}.png`)
        }
        await viewport(1280)
      }
    } finally {
      await browseAs(session)
      await send('Emulation.clearDeviceMetricsOverride')
      await api('POST', `/pages/${page}/trash`, {})
      for (const one of extras) await api('POST', `/pages/${one}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
