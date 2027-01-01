import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, check, clickText, createPage, evaluate, has, key, MOD, move, openTab, press, readBody, release, saveBody, sectionIf,
    sectionThrew, send, setDark, SHIFT, snap, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('링크에 올려놓기 (LH-1 · F-01-03)')) { try {
    // 정본 §3.4 [보강 LH-1]. 글 속 링크에 마우스를 두면 주소 · 복사 · 고치기 · 링크 떼기의 창이 선다. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const LONG = `https://example.com/lh1/${'a'.repeat(60)}/tail-${stamp}`
    const NEXT = `https://example.org/next-${stamp}`
    const target = await createPage({ title: `링크가 가리키는 글 ${stamp}` })
    const page = await createPage({ title: `링크 창 ${stamp}` })
    const linkRun = (text, url, bold = false) => {
      const base = textRun(text)
      return { ...base, href: url, text: { content: text, link: { url } }, annotations: { ...base.annotations, bold } }
    }
    const ids = { mixed: randomUUID(), app: randomUUID(), db: randomUUID(), shared: randomUUID(), plain: randomUUID() }
    const db = (await api('POST', '/databases', { name: `링크가 가리키는 표 ${stamp}`, privateTop: true })).body.database
    const block = (id, title) => ({ id, type: 'paragraph', title, properties: {}, format: {}, children: [] })
    await saveBody(page, {
      blocks: [
        block(ids.mixed, [textRun('앞 '), linkRun('문서 ', LONG), linkRun('굵은', LONG, true), linkRun(' 링크', LONG), textRun(' 뒤')]),
        block(ids.app, [textRun('가리킴 '), linkRun('앱 안 글', `${BASE}/w/${workspaceId}/${target}`), textRun(' 끝')]),
        block(ids.db, [linkRun('표로 가는 글', `/w/${workspaceId}/db/${db.id}`)]),
        block(ids.shared, [linkRun('함께 고치는 글', LONG)]),
        block(ids.plain, [textRun('여기에 친다')]),
      ],
    })

    const CARD = '[data-testid="link-card"]'
    const ADDRESS = '[data-testid="link-card-address"]'
    const inBlock = (id) => `[data-block-id="${id}"]`
    const linkOf = (id) => `${inBlock(id)} a`
    /** 그 요소의 첫 조각 가운데. */
    const spot = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null
      const r = e.getClientRects()[0]; return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    const away = () => move(5, 5)
    /** 마우스를 링크 위로 — 밖에서 들어온다. */
    const hover = async (id) => {
      await away()
      const at = await spot(linkOf(id))
      await move(at.x - 2, at.y)
      await move(at.x, at.y)
      return at
    }
    const shown = (ms = 8000) => waitFor(`!!document.querySelector('${CARD}')`, ms)
    const gone = (ms = 5000) => waitFor(`!document.querySelector('${CARD}')`, ms)
    const cardText = () => evaluate(`document.querySelector('${CARD}')?.textContent ?? ''`)
    const press_ = (label) => clickText(label, `${CARD} button`)
    /** 창의 n 번째 입력칸을 통째로 골라 둔다. */
    const selectField = (n) => evaluate(`(() => { const i = document.querySelectorAll('${CARD} input')[${n}]; i.focus(); i.select(); return true })()`)
    /** 블록의 링크 — [글, 주소, 굵게] 들. */
    const runs = async (id) => (await readBody(page)).doc.blocks.find((b) => b.id === id).title.map((r) => [r.text.content, r.text.link?.url ?? null, r.annotations.bold])
    const saved = async (id, expected) => {
      let now = null
      for (let i = 0; i < 80; i += 1) {
        now = JSON.stringify(await runs(id))
        if (now === JSON.stringify(expected)) return { ok: true, now }
        await sleep(150)
      }
      return { ok: false, now }
    }
    const domLinks = (id) => evaluate(`[...document.querySelectorAll(${JSON.stringify(linkOf(id))})].map((a) => a.getAttribute('href') + '|' + a.textContent).join(',')`)
    const editorFocused = () => evaluate(`document.activeElement?.classList.contains('ProseMirror') === true`)
    const open = async (width = null) => {
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector(${JSON.stringify(linkOf(ids.app))}) && document.querySelector('section[aria-label="본문"]')?.getAttribute('data-online') === 'true'`, 20000)
      await waitHydrated('.blk-editor')
      if (width === null) await sleep(300)
    }
    const caretInto = async (selector) => {
      const at = await spot(selector)
      await move(at.x, at.y)
      await press(at.x, at.y)
      await release(at.x, at.y)
      await waitFor(`document.activeElement?.classList.contains('ProseMirror') === true`, 5000)
      await sleep(300) // 편집기가 DOM 의 캐럿을 읽는 것(selectionchange)은 한 박자 뒤다
    }

    try {
      await open()

      // ── 뜨고 접힌다 ──
      await caretInto(inBlock(ids.plain))
      await hover(ids.mixed)
      check('★ 링크에 마우스를 두면 창이 선다', await shown())
      const address = await evaluate(`(() => { const e = document.querySelector('${ADDRESS}'); return { text: e?.textContent ?? '', title: e?.title ?? '' } })()`)
      check('★ 긴 주소는 가운데를 줄이고 title 에 전체', address.title === LONG && address.text.includes('…') && address.text.length < LONG.length && address.text.endsWith(`tail-${stamp}`), JSON.stringify(address))
      check('★ 창은 포커스를 빼앗지 않는다', await editorFocused())
      check('★ 고칠 수 있으면 복사 · 고치기 · 링크 떼기', /복사.*고치기.*링크 떼기/.test(await cardText()), await cardText())
      await snap('lh1-view-light.png')
      await setDark(true)
      await snap('lh1-view-dark.png')
      await setDark(false)
      await away()
      check('★ 떠나면 사라진다', await gone())

      await hover(ids.mixed)
      await shown()
      const inside = await spot(ADDRESS)
      await move(inside.x, inside.y)
      await sleep(700)
      check('★ 창 위로 옮기면 남는다', await has(CARD))

      await evaluate(`(() => { window.__lh1Copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__lh1Copied.push(t) } } }); return true })()`)
      await press_('복사')
      check('★ 복사 — 전체 주소', await waitFor(`window.__lh1Copied?.[0] === ${JSON.stringify(LONG)}`, 5000), await evaluate('JSON.stringify(window.__lh1Copied)'))
      await key('Escape')
      check('★ Esc 로 닫는다', await gone())

      // ── 앱 안 페이지 ──
      await hover(ids.app)
      await shown()
      check('★ 이 앱의 페이지면 그 제목을 보인다', await waitFor(`document.querySelector('${ADDRESS}')?.textContent === ${JSON.stringify(`링크가 가리키는 글 ${stamp}`)}`, 10000), await cardText())
      await away()
      await gone()

      // ── 글 · 주소 고치기 ──
      await hover(ids.mixed)
      await shown()
      await press_('고치기')
      check('★ 고치기 — 첫 칸(글)에 포커스 · 지금 글과 주소가 들어 있다', await waitFor(`(() => { const [t, u] = document.querySelectorAll('${CARD} input'); return !!u && document.activeElement === t && t.value === '문서 굵은 링크' && u.value === ${JSON.stringify(LONG)} })()`, 5000))
      await away()
      await sleep(500)
      check('★ 고치는 중에는 마우스가 떠나도 남는다', await has(CARD))
      await snap('lh1-edit-light.png')
      await setDark(true)
      await snap('lh1-edit-dark.png')
      await setDark(false)
      await selectField(1)
      await typeText('javascript:alert(1)')
      await key('Enter')
      check('★ 위험한 주소는 거부하고 까닭을 말한다', await waitFor(`document.querySelector('${CARD} [role="alert"]')?.textContent.includes('http · https · mailto')`, 5000), await cardText())
      check('거부하면 링크는 그대로', (await domLinks(ids.mixed)).includes(LONG), await domLinks(ids.mixed))
      await selectField(1)
      await typeText(NEXT)
      await key('Enter')
      check('★ Enter 저장 — 창이 닫히고 편집기로 포커스', (await gone()) && (await editorFocused()))
      const moved = await saved(ids.mixed, [['앞 ', null, false], ['문서 ', NEXT, false], ['굵은', NEXT, true], [' 링크', NEXT, false], [' 뒤', null, false]])
      check('★ 주소를 고치면 나뉜 조각 모두가 바뀌고 굵게가 남는다(서버에 저장)', moved.ok, moved.now)

      await open()
      check('★ 새로 읽어도 고친 주소', (await domLinks(ids.mixed)).split(',').every((s) => s.startsWith(NEXT)), await domLinks(ids.mixed))

      await caretInto(inBlock(ids.plain))
      await hover(ids.mixed)
      await shown()
      await press_('고치기')
      await waitFor(`document.querySelectorAll('${CARD} input').length === 2`, 5000)
      await selectField(0)
      await typeText('문서 굵은 모음')
      await key('Enter')
      await gone()
      const renamed = await saved(ids.mixed, [['앞 ', null, false], ['문서 ', NEXT, false], ['굵은', NEXT, true], [' 모음', NEXT, false], [' 뒤', null, false]])
      check('★ 글을 고쳐도 굵게 · 링크가 남는다', renamed.ok, renamed.now)

      // ── 떼기와 되돌리기 ──
      await caretInto(inBlock(ids.plain))
      await key('End')
      await typeText(' 더함')
      await hover(ids.mixed)
      await shown()
      await press_('링크 떼기')
      check('★ 링크 떼기 — 글은 남고 링크가 없다', (await gone()) && (await domLinks(ids.mixed)) === '' && (await evaluate(`document.querySelector('${inBlock(ids.mixed)}').textContent.includes('문서 굵은 모음')`)), await domLinks(ids.mixed))
      await key('z', MOD)
      const back = await waitFor(`document.querySelectorAll(${JSON.stringify(linkOf(ids.mixed))}).length > 0`, 5000)
      check('★ 되돌리기 한 번에 돌아오고 · 그 앞에 친 글은 그대로', back && (await evaluate(`document.querySelector('${inBlock(ids.plain)}').textContent.includes('여기에 친다 더함')`)), await domLinks(ids.mixed))

      // ── 치는 중 · 서식 툴바 ──
      await caretInto(inBlock(ids.plain))
      await hover(ids.mixed)
      await typeText('ㅋ')
      await key('End')
      await sleep(800)
      check('★ 치는 중에는 뜨지 않는다', !(await has(CARD)))
      await key('Home', SHIFT)
      await waitFor(`!!document.querySelector('.blk-format-toolbar')`, 8000)
      await hover(ids.mixed)
      await sleep(800)
      check('★ 서식 툴바가 떠 있으면 뜨지 않는다', !(await has(CARD)) && (await has('.blk-format-toolbar')))

      // ── Alt+Enter ──
      await key('End') // 고른 글을 푼다 — 툴바가 위 줄의 링크를 덮는다
      await waitFor(`!document.querySelector('.blk-format-toolbar')`, 5000)
      await away()
      await caretInto(linkOf(ids.mixed))
      await key('Enter', 1)
      check('★ 링크 안의 캐럿에서 Alt+Enter — 고치기 상태로 열고 첫 칸에 포커스', await waitFor(`!!document.querySelector('${CARD} input') && document.activeElement === document.querySelector('${CARD} input')`, 5000), await cardText())
      await key('Escape')
      check('★ Esc 는 창을 닫고 편집기로 돌려준다(블록을 고르지 않는다)', (await gone()) && (await editorFocused()) && !(await has('.blk-selected')))
      await caretInto(inBlock(ids.plain))
      await key('End')
      await sleep(300)
      await key('Enter', 1)
      await sleep(500)
      check('링크 밖의 Alt+Enter 는 아무것도 열지 않는다', !(await has(CARD)))

      // ── 375px · 만지기 ──
      try {
        await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 700, deviceScaleFactor: 1, mobile: false })
        await open()
        await hover(ids.mixed)
        await shown()
        const box = await evaluate(`(() => { const r = document.querySelector('${CARD}').getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth } })()`)
        check('★ 375px — 창이 화면 안에 선다', box.left >= 0 && box.right <= box.width, JSON.stringify(box))
        await snap('lh1-375-view.png')
        await press_('고치기')
        await waitFor(`document.querySelectorAll('${CARD} input').length === 2`, 5000)
        const editBox = await evaluate(`(() => { const r = document.querySelector('${CARD}').getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth } })()`)
        check('★ 375px — 고치는 창도 화면 안', editBox.left >= 0 && editBox.right <= editBox.width, JSON.stringify(editBox))
        await snap('lh1-375-edit.png')
        await key('Escape')
        await gone()

        await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 700, deviceScaleFactor: 1, mobile: true })
        await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
        await open()
        const at = await spot(linkOf(ids.mixed))
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(at.x), y: Math.round(at.y) }] })
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await sleep(900)
        check('★ 만질 때는 뜨지 않는다', !(await has(CARD)))
        await snap('lh1-375-touch.png')
      } finally {
        await send('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => undefined)
        await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      }

      // ── 데이터베이스 링크 · 제안 모드 · 남이 지운 링크 · 피크 ──
      await open()
      await hover(ids.db)
      await shown()
      check('★ 데이터베이스를 가리키면 그 이름을 보인다', await waitFor(`document.querySelector('${ADDRESS}')?.textContent === ${JSON.stringify(`링크가 가리키는 표 ${stamp}`)}`, 5000), await cardText())
      await away()
      await gone()

      const suggest = async (on) => {
        for (let i = 0; i < 4 && (await has('[data-testid="suggestion-mode-pill"]')) !== on; i += 1) {
          await key('s', MOD | SHIFT | 1)
          await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]') === ${on}`, 2000)
        }
        return waitFor(`(document.querySelector('.blk-editor')?.dataset.suggesting === 'true') === ${on}`, 3000)
      }
      await caretInto(inBlock(ids.plain))
      const suggestingOn = await suggest(true)
      await hover(ids.shared)
      await shown()
      await press_('링크 떼기')
      const said = await waitFor(`[...document.querySelectorAll('[role="status"], [role="alert"]')].some((e) => e.textContent.includes('제안'))`, 5000)
      check('★ 제안 모드에서는 링크를 떼지 못하고 까닭을 말한다', suggestingOn && said && (await domLinks(ids.shared)).includes(LONG),
        JSON.stringify({ suggestingOn, said, links: await domLinks(ids.shared) }))
      await caretInto(inBlock(ids.plain))
      await suggest(false)

      await hover(ids.shared)
      await shown()
      await press_('고치기')
      await waitFor(`!!document.querySelector('${CARD} input')`, 5000)
      const other = await openTab(`${BASE}/w/${workspaceId}/${page}`)
      let removed = false
      try {
        await other.waitFor(`!!document.querySelector(${JSON.stringify(linkOf(ids.shared))}) && document.querySelector('section[aria-label="본문"]')?.getAttribute('data-online') === 'true'`, 20000)
        await sleep(500)
        const at = await other.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(linkOf(ids.shared))}).getClientRects()[0]; return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
        for (const clickCount of [1, 2, 3]) {
          for (const type of ['mousePressed', 'mouseReleased']) await other.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount })
        }
        await sleep(300)
        await other.send('Input.insertText', { text: '남이 새로 쓴 글' })
        removed = await other.waitFor(`document.querySelector('${inBlock(ids.shared)}')?.textContent.includes('남이 새로 쓴 글') && !document.querySelector(${JSON.stringify(linkOf(ids.shared))})`, 5000)
      } finally {
        await other.close()
      }
      const arrived = await waitFor(`document.querySelector('${inBlock(ids.shared)}')?.textContent.includes('남이 새로 쓴 글')`, 8000)
      const stillOpen = await has(`${CARD} input`)
      await selectField(1)
      await typeText(NEXT)
      await key('Enter')
      check('★ 고치는 중에 남이 그 링크를 지우면 — 저장해도 남의 글을 건드리지 않고 닫힌다',
        removed && arrived && stillOpen && (await gone()) && (await evaluate(`document.querySelector('${inBlock(ids.shared)}').textContent`)).includes('남이 새로 쓴 글') && (await domLinks(ids.shared)) === '',
        JSON.stringify({ removed, arrived, stillOpen, links: await domLinks(ids.shared) }))

      const row = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [] })).body.row.id
      await saveBody(row, { blocks: [block(ids.plain.replace(/^./, '0'), [linkRun('피크 안의 링크', LONG)])] })
      const inPeek = `${inBlock(ids.plain.replace(/^./, '0'))} a`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?peek=${row}` })
      // 협업이 붙으며 본문이 다시 서는 사이에 재지 않는다 — 전체 판에서 링크가 없는 순간을 만났다(FX-39)
      await waitFor(`!!document.querySelector(${JSON.stringify(inPeek)}) && document.querySelector('section[aria-label="본문"]')?.getAttribute('data-online') === 'true'`, 20000)
      await waitHydrated('.blk-editor')
      await sleep(500)
      await away()
      const peekAt = await spot(inPeek)
      await move(peekAt.x - 2, peekAt.y)
      await move(peekAt.x, peekAt.y)
      const peekShown = await shown()
      const peekBox = await evaluate(`(() => { const r = document.querySelector('${CARD}')?.getBoundingClientRect(); return r ? { left: r.left, right: r.right, top: r.top, width: innerWidth } : null })()`)
      check('★ 피크 안에서도 링크 옆에 선다', peekShown && peekBox.right <= peekBox.width && Math.abs(peekBox.top - peekAt.y) < 40, JSON.stringify({ peekAt, peekBox }))
      await snap('lh1-peek.png')
      await key('Escape')
      check('★ 피크 안의 Esc 는 창만 닫는다', (await gone()) && (await evaluate('location.search')).includes('peek='), await evaluate('location.href'))

      // ── 읽기 전용(잠근 페이지) ──
      const lock = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${page}/lock`, { method: 'PUT', headers: authed })
      await open()
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false'`, 10000)
      await hover(ids.mixed)
      const lockedShown = await shown()
      const text = await cardText()
      check('★ 읽기 전용이면 주소와 복사만', lock.ok && lockedShown && text.includes('복사') && !text.includes('고치기') && !text.includes('떼기'), text)
    } finally {
      await setDark(false).catch(() => undefined)
      await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${page}/lock`, { method: 'DELETE', headers: authed }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
