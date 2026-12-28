import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, createUser, ctx, devtoolsPort, evaluate, joinAs, key, line, MOD, move, pageErrors, pagesUrl, press,
    readBody, rect, release, saveBody, sectionIf, sectionThrew, send, setDark, snap, textRun, waitFor, workspaceId,
  } = e2e

  if (sectionIf('토글의 접힘 기억 (TG-1 · F-01-13)')) { try {
    // 정본 §3.4 [보강 TG-1]. 접힘은 이 기기의 localStorage 에 남는다(문서에 쓰지 않는다) · 첫 그림부터 접혀 있다 · 끌어다 머무르면 펼친다 ·
    // 빈 토글 안내. 스스로 데이터를 만든다(API · 모듈) — E2E_ONLY 로 홀로 돈다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const { createSession } = await import(new URL('../../../src/lib/auth/session.ts', import.meta.url).href)
    const { withTransaction } = await import(new URL('../../../src/lib/db/tx.ts', import.meta.url).href)
    const dbMod = await import(new URL('../../../src/lib/database/database.ts', import.meta.url).href)
    const rowMod = await import(new URL('../../../src/lib/database/row.ts', import.meta.url).href)
    const stamp = Date.now().toString(36)
    const made = []
    const newPage = async (title, blocks) => {
      const id = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title }) })).json()).page.id
      made.push(id)
      await saveBody(id, { blocks })
      return id
    }
    const blk = (id, type, text, children = [], properties = {}) => ({ id, type, title: text === '' ? [] : [textRun(text)], properties, format: {}, children })
    const ROW = (id) => `.blk-editor [data-block-id="${id}"]`
    const ARROW = (id) => `${ROW(id)} > * > .blk-toggle-arrow`
    const HINT = (id) => `${ROW(id)} > .blk-toggle-empty`
    const shown = (selector) => evaluate(`(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length ?? 0) > 0`)
    const collapsedQ = (id) => `document.querySelector('${ROW(id)}')?.getAttribute('data-collapsed') === 'true'`
    const arrowClosedQ = (id) => `document.querySelector('${ARROW(id)}')?.getAttribute('aria-expanded') === 'false'`
    const stored = () => evaluate(`JSON.parse(localStorage.getItem('nc:collapsed-toggles') ?? '{}')`)
    const open = async (url, first) => {
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url })
      // 편집기는 클라이언트가 만든다 — 그 줄이 섰으면 처리기도 붙어 있다
      return waitFor(`!!document.querySelector('${ROW(first)}')`, 20000)
    }
    const urlOf = (page) => `${BASE}/w/${workspaceId}/${page}`
    const editable = () => waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
    /** 화살표를 눌러 접거나 편다 — 바라는 쪽이 될 때까지. */
    const fold = async (id, want) => {
      for (let i = 0; i < 5; i += 1) {
        if ((await evaluate(arrowClosedQ(id))) === want) return true
        await clickSelector(ARROW(id))
        if (await waitFor(want ? arrowClosedQ(id) : `!(${arrowClosedQ(id)})`, 2000)) return true
      }
      return false
    }
    const chord = async (name, code, vk, modifiers = 0) => {
      const base = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const modAltT = () => chord('t', 'KeyT', 84, MOD | 1)
    const cleanups = []
    try {
      // ── ① 접힘 기억 ─────────────────────────────────────────────────
      const ids = Object.fromEntries(['a', 'ac', 'h', 'hc', 'tail'].map((k) => [k, randomUUID()]))
      const page = await newPage(`토글 기억 TG-1 ${stamp}`, [
        blk(ids.a, 'toggle', '접는 토글', [blk(ids.ac, 'paragraph', '토글의 자식')]),
        blk(ids.h, 'heading_2', '접는 제목', [blk(ids.hc, 'paragraph', '제목의 자식')], { is_toggleable: true }),
        blk(ids.tail, 'paragraph', '끝'),
      ])
      const other = await newPage(`토글 기억 다른 곳 ${stamp}`, [blk(randomUUID(), 'paragraph', '다른 곳')])
      const bodyBefore = JSON.stringify((await readBody(page)).doc.blocks)
      await open(urlOf(page), ids.tail)
      await editable()
      check('전제 — 처음 보는 토글은 펼친 채다(저장된 것 없음)', (await shown(ROW(ids.ac))) && (await shown(ROW(ids.hc))) && (await stored())[page] === undefined)
      check('★ 접으면 이 기기에 적는다(토글 · 토글 제목)',
        (await fold(ids.a, true)) && (await fold(ids.h, true)) && JSON.stringify((await stored())[page]) === JSON.stringify([ids.a, ids.h]), JSON.stringify(await stored()))

      // 새로 고침 — 자식이 한 번이라도 그려지는지 처음부터 지켜본다(MutationObserver · 프레임)
      const { identifier: watcher } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
          window.__tg = { seen: 0, flash: 0 }
          const look = () => {
            for (const id of ['${ids.ac}', '${ids.hc}']) {
              const e = document.querySelector('[data-block-id="' + id + '"]')
              if (!e) continue
              window.__tg.seen += 1
              if (e.getClientRects().length > 0) window.__tg.flash += 1
            }
          }
          new MutationObserver(look).observe(document, { childList: true, subtree: true, attributes: true })
          const tick = () => { look(); requestAnimationFrame(tick) }
          requestAnimationFrame(tick)
        })()` })
      cleanups.push(() => send('Page.removeScriptToEvaluateOnNewDocument', { identifier: watcher }))
      await open(urlOf(page), ids.tail)
      await sleep(800)
      const seen = await evaluate('window.__tg')
      check('★ 새로 고쳐도 첫 그림부터 접혀 있다 — 토글 · 토글 제목의 자식이 한 번도 보이지 않는다',
        (await evaluate(collapsedQ(ids.a))) && (await evaluate(collapsedQ(ids.h))) && (await evaluate(arrowClosedQ(ids.a))) && seen.seen > 0 && seen.flash === 0, JSON.stringify(seen))
      await cleanups.pop()()
      await snap('tg1-collapsed.png')

      await open(urlOf(other), (await readBody(other)).doc.blocks[0].id)
      await open(urlOf(page), ids.tail)
      check('★ 다른 페이지에 갔다 와도 접혀 있다', (await waitFor(collapsedQ(ids.a), 5000)) && (await evaluate(collapsedQ(ids.h))))

      // Mod+Alt+T — 모두 열고, 모두 닫는다. 둘 다 적힌다
      await editable()
      const focusTail = async () => {
        for (let i = 0; i < 20; i += 1) {
          await clickSelector(`${ROW(ids.tail)} p`)
          if (await waitFor(`document.activeElement?.classList.contains('ProseMirror')`, 500)) return true
        }
        return false
      }
      await focusTail()
      await modAltT()
      await waitFor(`!(${collapsedQ(ids.a)}) && !(${collapsedQ(ids.h)})`, 5000)
      check('★ Mod+Alt+T 로 모두 열면 그 칸을 지운다', (await stored())[page] === undefined, JSON.stringify(await stored()))
      await open(urlOf(page), ids.tail)
      check('…새로 고쳐도 펼친 채다', (await shown(ROW(ids.ac))) && (await shown(ROW(ids.hc))))
      await editable()
      await focusTail()
      await modAltT()
      await waitFor(`${collapsedQ(ids.a)} && ${collapsedQ(ids.h)}`, 5000)
      await open(urlOf(page), ids.tail)
      check('★ Mod+Alt+T 로 모두 닫은 것도 새로 고쳐 남는다', (await waitFor(`${collapsedQ(ids.a)} && ${collapsedQ(ids.h)}`, 5000)))

      // 해시 — 접힌 토글 안의 블록으로 열면 펼친다
      await open(urlOf(other), (await readBody(other)).doc.blocks[0].id)
      await open(`${urlOf(page)}#${ids.ac}`, ids.tail)
      check('★ 접힌 토글 안을 가리키는 해시로 열면 펼친다(다른 토글은 접힌 채) · 적어 둔 것에서도 뺀다',
        (await waitFor(`!(${collapsedQ(ids.a)})`, 5000)) && (await evaluate(collapsedQ(ids.h))) && JSON.stringify((await stored())[page]) === JSON.stringify([ids.h]), JSON.stringify(await stored()))
      await sleep(600)
      check('★ 서버 본문은 그대로다 — 접기가 문서를 바꾸지 않는다', JSON.stringify((await readBody(page)).doc.blocks) === bodyBefore)

      // 다른 사람(다른 브라우저 컨텍스트) — 펼쳐져 있다
      await open(urlOf(page), ids.tail)
      await fold(ids.a, true)
      const mate = await joinAs(workspaceId, await createUser(`토글 동료 ${stamp}`), 'member')
      const mateSession = await withTransaction((tx) => createSession(tx, { userId: mate.userId, authMethod: 'login_code', mfaSatisfied: false, ip: null, userAgent: 'e2e' }))
      {
        const version = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/version`)).json()
        const ws = new WebSocket(version.webSocketDebuggerUrl)
        await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no })
        let seq = 0
        const waiting = new Map()
        ws.onmessage = (e) => {
          const m = JSON.parse(e.data)
          if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id) }
        }
        const call = (method, params = {}, sessionId = undefined) => new Promise((ok, no) => {
          const id = ++seq
          waiting.set(id, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)))
          ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
        })
        let browserContextId = null
        try {
          ;({ browserContextId } = await call('Target.createBrowserContext', { disposeOnDetach: true }))
          const { targetId } = await call('Target.createTarget', { url: 'about:blank', browserContextId })
          const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
          await call('Network.setCookie', { name: 'nc_session', value: mateSession.token, domain: 'localhost', path: '/', httpOnly: true }, sessionId)
          await call('Page.navigate', { url: urlOf(page) }, sessionId)
          const visible = `(document.querySelector('${ROW(ids.ac)}')?.getClientRects().length ?? 0) > 0 && !!document.querySelector('${ROW(ids.tail)}')`
          let ok = false
          for (const end = Date.now() + 30000; Date.now() < end && !ok; await sleep(150)) {
            ok = (await call('Runtime.evaluate', { expression: visible, returnByValue: true }, sessionId)).result.value === true
          }
          check('★ 다른 사람(다른 브라우저 컨텍스트)에게는 펼쳐져 있다 — 내가 접은 것이 번지지 않는다', ok && (await evaluate(collapsedQ(ids.a))))
        } finally {
          if (browserContextId !== null) await call('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined)
          ws.close()
        }
      }

      // 저장소가 던져도 접기는 된다
      const { identifier: blocked } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
          for (const name of ['getItem', 'setItem', 'removeItem']) {
            const real = Storage.prototype[name]
            Storage.prototype[name] = function (key, ...rest) {
              if (key === 'nc:collapsed-toggles') { window.__tgThrown = (window.__tgThrown ?? 0) + 1; throw new DOMException('막힘', 'SecurityError') }
              return real.call(this, key, ...rest)
            }
          }
        })()` })
      cleanups.push(() => send('Page.removeScriptToEvaluateOnNewDocument', { identifier: blocked }))
      await open(urlOf(page), ids.tail)
      const errorsBefore = pageErrors.length
      const opened = await shown(ROW(ids.ac))
      const folded = await fold(ids.a, true)
      const hidden = !(await shown(ROW(ids.ac)))
      const unfolded = await fold(ids.a, false)
      check('★ 저장소를 못 써도 접고 편다 — 화면 오류 없이 지금 화면에서만',
        opened && folded && hidden && unfolded && (await evaluate('window.__tgThrown > 0')) && pageErrors.length === errorsBefore, JSON.stringify({ opened, folded, hidden, unfolded, errors: pageErrors.slice(errorsBefore) }))
      await cleanups.pop()()

      // ── ② 피크와 페이지 ─────────────────────────────────────────────
      const made1 = await dbMod.createDatabase(ctx, { name: `토글 피크 ${stamp}` })
      if (!made1.ok) throw new Error(`데이터베이스 준비 실패: ${made1.reason}`)
      const table = made1.value
      made.push(table.id)
      const madeRow = await rowMod.createRow(ctx, table.dataSourceId, {})
      if (!madeRow.ok) throw new Error(`행 준비 실패: ${madeRow.reason}`)
      const row = madeRow.value.id
      const [rt, rc] = [randomUUID(), randomUUID()]
      await saveBody(row, { blocks: [blk(rt, 'toggle', '행의 토글', [blk(rc, 'paragraph', '행의 자식')])] })
      const peekUrl = `${BASE}/w/${workspaceId}/db/${table.id}?peek=${row}`
      await open(peekUrl, rt)
      await editable()
      check('전제 — 피크의 토글을 접는다', await fold(rt, true))
      await open(urlOf(row), rt)
      const asPage = await waitFor(collapsedQ(rt), 5000)
      await fold(rt, false)
      await open(peekUrl, rt)
      check('★ 피크와 페이지가 같은 기억을 쓴다 — 피크에서 접은 것이 페이지에서 접혀 있고, 페이지에서 편 것이 피크에서 펴져 있다',
        asPage && (await shown(ROW(rc))), String(asPage))

      // ── ③ 끌어다 머무르면 펼친다 ─────────────────────────────────────
      const d = Object.fromEntries(['mover', 'gap', 't1', 't1c', 't2', 't2c', 'tail'].map((k) => [k, randomUUID()]))
      const dragPage = await newPage(`토글 끌기 TG-1 ${stamp}`, [
        blk(d.mover, 'paragraph', '옮길 블록'),
        blk(d.gap, 'paragraph', '사이'),
        blk(d.t1, 'toggle', '머무를 토글 하나', [blk(d.t1c, 'paragraph', '하나의 자식')]),
        blk(d.t2, 'toggle', '머무를 토글 둘', [blk(d.t2c, 'paragraph', '둘의 자식')]),
        blk(d.tail, 'paragraph', '끝'),
      ])
      const shape = async () => (await readBody(dragPage)).doc.blocks.map((b) => (b.children.length === 0 ? b.title[0]?.text?.content ?? b.title[0]?.plain_text ?? b.id : [b.id, b.children.map((c) => c.id)]))
      const tree = async () => (await readBody(dragPage)).doc.blocks.map((b) => [b.id, b.children.map((c) => c.id)])
      const START = JSON.stringify(await tree())
      await open(urlOf(dragPage), d.tail)
      await editable()
      await fold(d.t1, true)
      await fold(d.t2, true)
      /** 줄의 아래 절반 · 들여쓰지 않은 자리 — 접힌 토글이면 "뒤", 펼친 뒤 다시 재면 "첫 자식"이다. */
      const spot = async (id) => {
        const l = await line(id)
        return [l.x + 8, l.y + l.h * 0.75]
      }
      const grab = async (id) => {
        const l = await line(id)
        await move(l.x + 30, l.y + l.h / 2)
        await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 5000)
        const g = await rect('.blk-gutter-grip')
        await move(g.x + g.w / 2, g.y + g.h / 2)
        await press(g.x + g.w / 2, g.y + g.h / 2)
        await move(g.x + g.w / 2 + 12, g.y + g.h / 2 + 12, true)
      }
      const moveTo = async (id) => {
        const [x, y] = await spot(id)
        await move(x, y, true)
        return [x, y]
      }
      const openedQ = (id) => `!(${collapsedQ(id)})`

      await grab(d.mover)
      await moveTo(d.t1)
      await sleep(200)
      await moveTo(d.gap)
      await sleep(1000)
      check('★ 스쳐 지나가면 펼치지 않는다(600ms 전에 벗어남)', (await evaluate(collapsedQ(d.t1))) && (await evaluate(collapsedQ(d.t2))))
      const [x1, y1] = await moveTo(d.t1)
      const early = await evaluate(collapsedQ(d.t1))
      const sprung = await waitFor(openedQ(d.t1), 5000)
      check('★ 끌다가 접힌 토글 줄에 머무르면 펼친다(바로는 아니다)', early && sprung, JSON.stringify({ early, sprung }))
      await snap('tg1-dragging.png')
      await key('Escape')
      await release(x1, y1)
      await sleep(400)
      check('★ Esc 로 취소하면 끌기가 펼친 것은 다시 접는다 · 본문 순서 그대로',
        (await evaluate(collapsedQ(d.t1))) && JSON.stringify(await tree()) === START && (await stored())[dragPage]?.length === 2, JSON.stringify(await stored()))

      // 하나를 펼치고 둘로 옮겨 가 놓는다 — 놓은 곳만 남는다. 포인터를 움직이지 않고 놓는다(펼친 뒤 다시 잰다)
      await grab(d.mover)
      await moveTo(d.t1)
      await waitFor(openedQ(d.t1), 5000)
      const [x2, y2] = await moveTo(d.t2)
      const both = await waitFor(openedQ(d.t2), 5000)
      await sleep(100)
      await release(x2, y2)
      const inside = await waitFor(`document.querySelector('${ROW(d.t2)} > .blk-group > [data-block-id]')?.getAttribute('data-block-id') === '${d.mover}'`, 5000)
      check('★ 펼친 뒤 가만히 놓으면 그 토글의 첫 자식이 된다(줄의 자리를 다시 쟀다)', both && inside, JSON.stringify({ both, inside, shape: await shape() }))
      check('★ 놓은 자리의 토글만 펼친 채 · 지나온 토글은 다시 접는다',
        (await evaluate(collapsedQ(d.t1))) && !(await evaluate(collapsedQ(d.t2))) && JSON.stringify((await stored())[dragPage]) === JSON.stringify([d.t1]), JSON.stringify(await stored()))
      // 협업 서버의 저장은 조금 늦다 — 될 때까지 읽는다
      const moved = async () => JSON.stringify((await tree()).find(([id]) => id === d.t2)) === JSON.stringify([d.t2, [d.mover, d.t2c]])
      let savedInside = false
      for (let i = 0; i < 50 && !(savedInside = await moved()); i += 1) await sleep(200)
      check('서버 본문에서도 둘째 토글의 첫 자식이다', savedInside, JSON.stringify(await tree()))

      // 파일 끌기도 같다
      const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
      const fire = (type, x, y) => evaluate(`(() => {
          const dt = new DataTransfer()
          dt.items.add(new File([Uint8Array.from(atob('${PNG}'), (c) => c.charCodeAt(0))], '드롭.png', { type: 'image/png' }))
          document.querySelector('.blk-editor').dispatchEvent(new DragEvent('${type}', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y} }))
        })()`)
      const hold = async (id) => {
        const [x, y] = await spot(id)
        for (let i = 0; i < 40; i += 1) {
          await fire('dragover', x, y)
          await sleep(100)
          if (await evaluate(openedQ(id))) break
        }
        return evaluate(openedQ(id))
      }
      const heldFile = await hold(d.t1)
      await evaluate(`document.querySelector('.blk-editor').dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: null }))`)
      check('★ 파일을 끌어 머물러도 펼치고, 밖으로 나가면 다시 접는다', heldFile && (await waitFor(collapsedQ(d.t1), 3000)), String(heldFile))
      const heldAgain = await hold(d.t1)
      const [cx, cy] = await spot(d.t1c)
      await fire('dragover', cx, cy)
      await sleep(100)
      await fire('drop', cx, cy)
      const filed = await waitFor(`!!document.querySelector('${ROW(d.t1)} > .blk-group .blk-image')`, 10000)
      await sleep(300)
      check('★ 펼친 토글 안에 파일을 놓으면 들어가고 그 토글은 펼친 채다', heldAgain && filed && !(await evaluate(collapsedQ(d.t1))),
        JSON.stringify({ heldAgain, filed, where: await evaluate(`[...document.querySelectorAll('.blk-editor .blk-image')].map((e) => e.closest('[data-block-id]')?.parentElement?.closest('[data-block-id]')?.getAttribute('data-block-id') ?? 'top')`), t1: d.t1 }))

      // ── ④ 빈 토글 안내 ──────────────────────────────────────────────
      const e = Object.fromEntries(['empty', 'head', 'full', 'fullc', 'tail'].map((k) => [k, randomUUID()]))
      const emptyPage = await newPage(`빈 토글 TG-1 ${stamp}`, [
        blk(e.empty, 'toggle', '빈 토글 줄'),
        blk(e.head, 'heading_2', '빈 토글 제목', [], { is_toggleable: true }),
        blk(e.full, 'toggle', '찬 토글', [blk(e.fullc, 'paragraph', '자식')]),
        blk(e.tail, 'paragraph', '끝'),
      ])
      const TEXT = '빈 토글입니다. 눌러서 내용을 넣으세요.'
      await open(urlOf(emptyPage), e.tail)
      await editable()
      const hints = await evaluate(`[...document.querySelectorAll('.blk-editor .blk-toggle-empty')].map((b) => [b.parentElement.getAttribute('data-block-id'), b.tagName, b.tabIndex, b.textContent, b.getClientRects().length > 0])`)
      check('★ 자식 없는 토글 · 토글 제목 아래에만 안내가 선다 — 단추이고 탭 자리는 없다',
        JSON.stringify(hints) === JSON.stringify([[e.empty, 'BUTTON', -1, TEXT, true], [e.head, 'BUTTON', -1, TEXT, true]]), JSON.stringify(hints))
      const contrast = () => evaluate(`(() => {
          const lum = (c) => { const [r, g, b] = c.match(/[\\d.]+/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
          let at = document.querySelector('.blk-toggle-empty'); const fg = lum(getComputedStyle(at).color)
          let bg = 'rgb(255, 255, 255)'
          for (; at; at = at.parentElement) { const c = getComputedStyle(at).backgroundColor; if (c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') { bg = c; break } }
          const back = lum(bg)
          return { ratio: Math.round(((Math.max(fg, back) + 0.05) / (Math.min(fg, back) + 0.05)) * 100) / 100, bg }
        })()`)
      await move(1, 1)
      const light = await contrast()
      await snap('tg1-empty-light.png')
      await setDark(true)
      // 바탕이 바뀔 때까지 — 부하가 크면 400ms 안에 어두워지지 않아 밝은 색을 두 번 쟀다
      let night = await contrast()
      for (let waited = 0; night.bg === light.bg && waited < 5000; waited += 100) {
        await sleep(100)
        night = await contrast()
      }
      await sleep(300)
      night = await contrast()
      await snap('tg1-empty-dark.png')
      await setDark(false)
      check('★ 안내 글자의 대비 4.5:1 이상 — 밝은 · 어두운', light.ratio >= 4.5 && night.ratio >= 4.5 && light.bg !== night.bg, JSON.stringify({ light, night }))

      // 안내 글자와 눌러서 생긴 자식 글자의 왼쪽이 같다(누르면 글이 옆으로 튀지 않는다)
      for (const [name, id] of [['토글', e.empty], ['토글 제목', e.head]]) {
        const hintLeft = await evaluate(`(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('${HINT(id)}')); return r.getClientRects()[0].left })()`)
        await clickSelector(HINT(id))
        const child = `document.querySelector('${ROW(id)} > .blk-group > [data-block-id] > p')`
        await waitFor(`!!${child}`, 5000)
        const childLeft = await evaluate(`(() => { const p = ${child}; return p === null ? null : p.getBoundingClientRect().left + parseFloat(getComputedStyle(p).paddingLeft) })()`)
        check(`★ 안내 글자와 자식 문단 글자의 왼쪽이 같다(1px 안) — ${name}`, childLeft !== null && Math.abs(hintLeft - childLeft) <= 1, JSON.stringify({ hintLeft, childLeft }))
        await key('z', MOD)
        await waitFor(`!${child} && !!document.querySelector('${HINT(id)}')`, 5000)
      }

      // 캐럿 이동이 안내에 걸리지 않는다
      await clickSelector(`${ROW(e.empty)} .blk-text`)
      await key('End')
      await key('ArrowDown')
      check('빈 토글의 제목에서 ↓ 는 안내를 건너 다음 블록으로 간다',
        await waitFor(`document.querySelector('${ROW(e.head)}')?.contains(getSelection()?.anchorNode ?? null)`, 3000))

      const childQ = `document.querySelector('${ROW(e.empty)} > .blk-group > [data-block-id] > p')`
      const press1 = async () => {
        await clickSelector(HINT(e.empty))
        return waitFor(`!!${childQ} && ${childQ}.contains(getSelection()?.anchorNode ?? null) && document.activeElement?.classList.contains('ProseMirror')`, 5000)
      }
      check('★ 안내를 누르면 빈 문단 자식이 생기고 캐럿이 그 안이다 · 안내는 사라진다', (await press1()) && !(await evaluate(`!!document.querySelector('${HINT(e.empty)}')`)))
      await key('z', MOD)
      check('★ 되돌리기 한 번이면 다시 빈 토글이다', await waitFor(`!${childQ} && !!document.querySelector('${HINT(e.empty)}')`, 5000))
      await press1()
      await send('Input.insertText', { text: '안에 쓴 글' })
      await waitFor(`${childQ}?.textContent === '안에 쓴 글'`, 3000)
      await sleep(1200)
      const saved = (await readBody(emptyPage)).doc.blocks.find((b) => b.id === e.empty)
      check('서버에 자식 문단 하나와 친 글이 저장된다 — 안내 글은 문서에 없다',
        saved?.children.length === 1 && JSON.stringify(saved).includes('안에 쓴 글') && !JSON.stringify((await readBody(emptyPage)).doc.blocks).includes(TEXT), JSON.stringify(saved))

      // 자식 없는 토글의 삼각형 — 접으면 안내가 사라지고 기억한다
      check('★ 자식 없는 토글도 접을 수 있고 접으면 안내가 사라진다', (await fold(e.head, true)) && !(await shown(HINT(e.head))))
      await open(urlOf(emptyPage), e.tail)
      check('★ …새로 고쳐도 접힌 채 — 안내 없음 · 펴면 다시 선다',
        (await waitFor(arrowClosedQ(e.head), 5000)) && !(await shown(HINT(e.head))) && (await fold(e.head, false)) && (await shown(HINT(e.head))))

      // 게시 화면 · 내보내기 · 읽기 전용
      const published = await (await fetch(`${pagesUrl}/${emptyPage}/publish`, { method: 'PUT', headers: authed })).json()
      const html = await (await fetch(`${BASE}/p/${published.token}`)).text()
      const zipRes = await fetch(`${BASE}/api/workspaces/${workspaceId}/export?root=${emptyPage}`, { headers: authed })
      const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-toggle-export-'))
      try {
        const file = join(dir, 'export.zip')
        writeFileSync(file, Buffer.from(await zipRes.arrayBuffer()))
        const { findPython, runPythonJson } = await import(new URL('../../../src/lib/testing/external-tools.ts', import.meta.url).href)
        const python = findPython()
        const zip = python === null ? { texts: {}, error: 'python 을 찾지 못했다' } : runPythonJson(python, [
          'import sys, json, zipfile',
          'z = zipfile.ZipFile(sys.argv[1])',
          "print(json.dumps({'texts': {n: z.read(n).decode('utf-8') for n in z.namelist() if n.endswith('.md')}}))",
        ].join('\n'), [file])
        const md = Object.values(zip.texts ?? {}).join('\n')
        check('★ 게시 화면과 내보내기에는 안내가 없다', html.includes('빈 토글 줄') && !html.includes(TEXT) && md.includes('빈 토글 줄') && !md.includes(TEXT), `${zipRes.status} ${zip.error ?? ''}`)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
      await fetch(`${pagesUrl}/${emptyPage}/publish`, { method: 'DELETE', headers: authed })
      // 열려 있는 화면을 먼저 떠난다 — 잠그면 그 화면이 서버 렌더를 다시 받고, 받는 도중에 옮기면 서버가 끊긴 스트림을 찍는다
      await send('Page.navigate', { url: 'about:blank' })
      await fetch(`${pagesUrl}/${emptyPage}/lock`, { method: 'PUT', headers: authed })
      await open(urlOf(emptyPage), e.tail)
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false'`, 10000)
      check('★ 읽기 전용(잠긴 페이지)에는 안내가 보이지 않는다 · 접기는 된다',
        !(await shown(HINT(e.head))) && (await fold(e.full, true)) && !(await shown(ROW(e.fullc))))
      await send('Page.navigate', { url: 'about:blank' })
      await fetch(`${pagesUrl}/${emptyPage}/lock`, { method: 'DELETE', headers: authed })

      // ── ⑤ 동기화 블록의 사본 — 중첩 편집기에서도 눌러 넣고, 고칠 수 없으면 안내가 없다 ──────
      const y = Object.fromEntries(['src', 'toggle', 'srcEnd', 'copy', 'copyEnd'].map((k) => [k, randomUUID()]))
      const source = await newPage(`사본의 원본 TG-1 ${stamp}`, [
        { ...blk(y.src, 'synced_block', '', [blk(y.toggle, 'toggle', '원본 안의 빈 토글')]), title: [] },
        blk(y.srcEnd, 'paragraph', '원본 끝'),
      ])
      const holder = await newPage(`사본을 둔 페이지 TG-1 ${stamp}`, [
        { ...blk(y.copy, 'synced_block', ''), title: [], properties: { synced_from: y.src } },
        blk(y.copyEnd, 'paragraph', '사본 끝'),
      ])
      const COPY = `[data-block-id="${y.copy}"] .blk-synced-copy`
      const COPY_HINT = `${COPY} [data-copy-block-id="${y.toggle}"] > .blk-toggle-empty`
      const nestedIs = (value) => waitFor(`document.querySelector('${COPY} .blk-synced-nested')?.getAttribute('contenteditable') === '${value}'`, 15000)
      await open(urlOf(holder), y.copyEnd)
      check('전제 — 고칠 수 있는 사본에 안내가 보인다', (await nestedIs('true')) && (await waitFor(`(document.querySelector('${COPY_HINT}')?.getClientRects().length ?? 0) > 0`, 5000)))
      await send('Page.navigate', { url: 'about:blank' })
      await fetch(`${pagesUrl}/${source}/lock`, { method: 'PUT', headers: authed })
      await open(urlOf(holder), y.copyEnd)
      check('★ 원본이 잠겨 고칠 수 없는 사본에는 안내가 보이지 않는다(바깥은 고칠 수 있다)',
        (await nestedIs('false')) && (await editable()) !== false && !(await shown(COPY_HINT)), String(await shown(COPY_HINT)))
      await send('Page.navigate', { url: 'about:blank' })
      await fetch(`${pagesUrl}/${source}/lock`, { method: 'DELETE', headers: authed })
      await open(urlOf(holder), y.copyEnd)
      await nestedIs('true')
      await waitFor(`(document.querySelector('${COPY_HINT}')?.getClientRects().length ?? 0) > 0`, 5000)
      await clickSelector(COPY_HINT)
      const inCopy = await waitFor(`document.querySelector('${COPY} [data-copy-block-id="${y.toggle}"] > .blk-group p')?.contains(getSelection()?.anchorNode ?? null)`, 5000)
      await send('Input.insertText', { text: '사본에서 쓴 글' })
      let grown = null
      for (let i = 0; i < 40 && grown === null; i += 1) {
        await sleep(250)
        const at = (await readBody(source)).doc.blocks.find((b) => b.id === y.src)?.children?.find((b) => b.id === y.toggle)
        if (at?.children?.length === 1 && JSON.stringify(at.children[0].title).includes('사본에서 쓴 글')) grown = at
      }
      check('★ 사본에서 안내를 누르면 원본의 토글 안에 문단이 생기고 바로 쓸 수 있다', inCopy && grown !== null, JSON.stringify({ inCopy, grown: grown !== null }))
    } finally {
      for (const undo of cleanups.reverse()) await undo().catch(() => undefined)
      await setDark(false).catch(() => undefined)
      await evaluate(`localStorage.removeItem('nc:collapsed-toggles')`).catch(() => undefined)
      for (const id of made) await fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
