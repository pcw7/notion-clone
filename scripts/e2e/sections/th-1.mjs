import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, clickSelector, drag, E2E_NET_LATENCY, evaluate, key, line, makePage, MOD, move, openTab, pagesUrl, photos,
    readBody, rect, restartCollab, saveBody, sectionIf, sectionThrew, send, SHIFT, snap, stopCollab, textRun, typeText, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('토글 제목 (TH-1 · F-01-13)')) { try {
    // 정본 §3.4 [보강 TH-1]. 토글 제목 = heading_1~3 + properties.is_toggleable(참일 때만 키). 만드는 네 길(`/토글 제목` · 블록 메뉴의 바꾸기 ·
    // 제목 맨 앞의 `> ` · 토글 맨 앞의 `## `) · 접기 · 새로 고침 · 바꾸기의 담기 · 올리기(글의 차례가 같다) · 되돌리기 · Enter · Backspace · Tab ·
    // 찾기 · 두 참여자(한쪽이 끄는 동안 다른 쪽이 자식을 넣는다) · 끌어 넣기 · 공개 화면. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다.
    // 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now()
    const made = []
    const pageId = await makePage(`토글 제목 TH-1 ${stamp}`)
    made.push(pageId)
    const blk = (bid, type, text, children = [], properties = {}) => ({ id: bid, type, title: text === '' ? [] : [textRun(text)], properties, format: {}, children })
    const TH = { is_toggleable: true }
    const ids = Object.fromEntries(['slash', 'tg', 'tgc', 'h2a', 'a1', 'a2', 'h2b', 'b1', 'th', 'thc', 'tabme', 'plain', 'tail'].map((k) => [k, randomUUID()]))
    const nameOf = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]))
    await saveBody(pageId, {
      blocks: [
        blk(ids.slash, 'paragraph', ''),
        blk(ids.tg, 'toggle', '토글 다', [blk(ids.tgc, 'paragraph', '다의 자식')]),
        blk(ids.h2a, 'heading_2', '제목 가'),
        blk(ids.a1, 'paragraph', '가 아래 하나'),
        blk(ids.a2, 'paragraph', '가 아래 둘'),
        blk(ids.h2b, 'heading_2', '제목 나'),
        blk(ids.b1, 'paragraph', '나 아래'),
        blk(ids.th, 'heading_1', '접는 제목', [blk(ids.thc, 'paragraph', '접힌 글')], TH),
        blk(ids.tabme, 'paragraph', '탭'),
        blk(ids.plain, 'heading_3', '보통 제목'),
        blk(ids.tail, 'paragraph', '끝'),
      ],
    })
    // 서버 모양 — `>` 깊이 · 타입 줄임 · 글 · 토글 제목은 `^`
    const ABBR = { paragraph: 'p', toggle: 't', heading_1: 'h1', heading_2: 'h2', heading_3: 'h3' }
    const flat = (blocks, depth = 0, out = []) => {
      for (const b of blocks) {
        out.push(`${'>'.repeat(depth)}${ABBR[b.type] ?? b.type}:${(b.title ?? []).map((r) => r.plain_text).join('')}${b.properties?.is_toggleable === true ? '^' : ''}`)
        flat(b.children ?? [], depth + 1, out)
      }
      return out
    }
    const serverShape = async () => flat((await readBody(pageId)).doc.blocks).join(' | ')
    const settled = async (want, ms = 10000) => {
      let got = ''
      for (let i = 0; i < ms / 150; i += 1) {
        got = await serverShape()
        if (got === want) return got
        await sleep(150)
      }
      return got
    }
    /** 글만 문서 차례로 — 담기 · 올리기가 글을 잃거나 섞지 않았는가. */
    const serverTexts = async () => flat((await readBody(pageId)).doc.blocks).map((s) => s.replace(/^>*[a-z0-9_]+:/, '').replace(/\^$/, ''))

    // 화면 모양 — 이름(자식…) · 토글 제목은 `^`
    const ROWB = (bid) => `.blk-editor [data-block-id="${bid}"]`
    const domShape = async () => {
      const tree = await evaluate(`(() => {
          const walk = (group) => [...group.children].filter((c) => c.hasAttribute('data-block-id')).map((c) => {
            const kids = c.querySelector(':scope > .blk-group')
            return [c.getAttribute('data-block-id'), c.firstElementChild?.classList.contains('blk-toggle-heading') ?? false, kids ? walk(kids) : []]
          })
          const root = document.querySelector('.blk-editor > .blk-group')
          return root ? walk(root) : []
        })()`)
      const show = (list) => list.map(([bid, toggle, kids]) => `${nameOf[bid] ?? bid.slice(0, 4)}${toggle ? '^' : ''}${kids.length > 0 ? `(${show(kids)})` : ''}`).join(' ')
      return show(tree)
    }
    const domIs = async (want, ms = 5000) => {
      for (let i = 0; i < ms / 100; i += 1) {
        if ((await domShape()) === want) return true
        await sleep(100)
      }
      return false
    }
    const isToggleHeading = (bid, level) => `!!document.querySelector('${ROWB(bid)} > .blk-toggle-heading[data-block-type="heading_${level}"] > h${level}.blk-text')`
    const ARROW = (bid) => `${ROWB(bid)} > .blk-toggle-heading > .blk-toggle-arrow`
    const collapsedQ = (bid) => `(document.querySelector('${ROWB(bid)}')?.getAttribute('data-collapsed') === 'true')`
    const visibleQ = (bid) => `(() => { const e = document.querySelector('${ROWB(bid)}'); return !!e && e.getClientRects().length > 0 })()`
    const setCollapsed = async (bid, want) => {
      for (let i = 0; i < 5; i += 1) {
        if ((await evaluate(collapsedQ(bid))) === want) return true
        await clickSelector(ARROW(bid))
        if (await waitFor(want ? collapsedQ(bid) : `!${collapsedQ(bid)}`, 2000)) return true
      }
      return false
    }
    const chord = async (name, code, vk, modifiers = 0) => {
      const base = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    /** 그 블록 글의 맨 앞(`start`) · 맨 끝(`end`)에 캐럿 — 줄을 누르고 Home · End. 캐럿이 그 자리에 선 것까지 본다. */
    const caretIn = async (bid, edge) => {
      for (let i = 0; i < 8; i += 1) {
        await evaluate(`document.querySelector('${ROWB(bid)}')?.scrollIntoView({ block: 'center' })`)
        const r = await rect(`${ROWB(bid)} > :first-child`)
        if (r !== null) await click(r.x + Math.min(r.w - 8, 200), r.y + r.h - 12)
        await sleep(60)
        if (edge === 'start') await chord('Home', 'Home', 36)
        else await key('End')
        await sleep(60)
        const ok = await evaluate(`(() => {
            const s = getSelection()
            if (!s || !s.isCollapsed || !s.anchorNode || !document.activeElement?.classList.contains('ProseMirror')) return false
            const el = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement
            const row = el?.closest('[data-block-id]')
            if (row?.getAttribute('data-block-id') !== '${bid}') return false
            const own = row.firstElementChild.querySelector('.blk-text') ?? row.firstElementChild
            const range = document.createRange()
            if ('${edge}' === 'start') { range.setStart(own, 0); range.setEnd(s.anchorNode, s.anchorOffset) } else { range.setStart(s.anchorNode, s.anchorOffset); range.setEnd(own, own.childNodes.length) }
            return range.toString().length === 0
          })()`)
        if (ok) return true
        await sleep(200)
      }
      return false
    }
    const MENU = '[role="menu"][aria-label="블록 메뉴"]'
    /** 블록 메뉴 › 변환 › 그 이름 — 'ok' 이면 눌렀고 메뉴가 닫혔다. 아니면 어디서 멈췄는지. */
    const pickTurnInto = async (bid, label) => {
      if (!(await caretIn(bid, 'end'))) return 'caret'
      await key('/', MOD)
      if (!(await waitFor(`!!document.querySelector('${MENU}')?.contains(document.activeElement)`, 10000))) return 'menu'
      await key('Enter')
      if (!(await waitFor(`!!document.querySelector('[role="menu"][aria-label="변환"]')`, 10000))) return 'submenu'
      const spot = () => evaluate(`(() => {
          const e = [...document.querySelectorAll('[role="menu"][aria-label="변환"] .blk-menu-item')].find((x) => x.textContent.replace('✓', '').trim() === ${JSON.stringify(label)})
          if (!e || e.getAttribute('aria-disabled') === 'true') return null
          e.scrollIntoView({ block: 'nearest' })
          const r = e.getBoundingClientRect()
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
        })()`)
      // 마우스를 올리고 자리가 멎은 뒤에 누른다 — 메뉴가 서는 자리에 있던 마우스가 다른 항목에 커서를 놓으면 그 항목이 보이게 굴러,
      // 재자마자 누르면 옆 항목이 눌릴 수 있다("제목 1" 을 눌렀는데 "제목 2" 가 됐다 · 바쁜 판에서 한 번).
      let at = await spot()
      if (at !== null) await move(at.x, at.y)
      for (let i = 0; at !== null && i < 40; i += 1) {
        await evaluate('new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(true))))')
        const next = await spot()
        if (next !== null && Math.abs(next.x - at.x) < 1 && Math.abs(next.y - at.y) < 1) break
        console.log(`  · 하위 메뉴가 움직였다(${label}) ${JSON.stringify(at)} → ${JSON.stringify(next)}`)
        at = next
        if (at !== null) await move(at.x, at.y)
      }
      if (at === null) return `item(${await evaluate(`[...document.querySelectorAll('[role="menu"][aria-label="변환"] .blk-menu-item')].map((x) => x.textContent + ':' + x.getAttribute('aria-disabled')).join(',')`)})`
      await click(at.x, at.y)
      return (await waitFor(`!document.querySelector('${MENU}')`, 10000)) ? 'ok' : 'open'
    }
    /**
     * 같은 길인데 **마우스를 올린 것이 그려진 바로 그 순간에** 누른다(MutationObserver — 그린 뒤 · 미뤄 둔 효과가 돌기 전). 느린 컴퓨터에서
     * 올리자마자 누르는 것과 같다. 예전에는 뒤늦게 돈 효과가 닫힌 메뉴의 항목으로 포커스를 도로 가져가 `body` 에 남았다.
     */
    const pickTurnIntoAtOnce = async (bid, label) => {
      if (!(await caretIn(bid, 'end'))) return 'caret'
      await move(2, 2) // 메뉴가 서는 자리에 마우스가 있으면 그 항목이 커서를 가져간다
      await key('/', MOD)
      if (!(await waitFor(`!!document.querySelector('${MENU}')?.contains(document.activeElement)`, 10000))) return 'menu'
      await key('Enter')
      if (!(await waitFor(`!!document.querySelector('[role="menu"][aria-label="변환"]')?.contains(document.activeElement)`, 10000))) return 'submenu'
      await sleep(200)
      const pressed = await evaluate(`(async () => {
          const menu = document.querySelector('[role="menu"][aria-label="변환"]')
          const item = [...menu.querySelectorAll('.blk-menu-item')].find((x) => x.textContent.replace('✓', '').trim() === ${JSON.stringify(label)})
          if (!item || item.getAttribute('aria-disabled') === 'true') return 'item'
          const from = document.activeElement
          if (from === item || !menu.contains(from)) return 'cursor(' + from.textContent + ')'
          return new Promise((ok) => {
            const seen = new MutationObserver(() => { seen.disconnect(); item.click(); ok('ok') })
            seen.observe(menu, { attributes: true, subtree: true, childList: true })
            // React 는 항목에서 항목으로 옮긴 것을 mouseout 의 relatedTarget 으로 안다
            from.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: item }))
            setTimeout(() => { seen.disconnect(); ok('no-hover') }, 5000)
          })
        })()`)
      if (pressed !== 'ok') return pressed
      return (await waitFor(`!document.querySelector('${MENU}')`, 10000)) ? 'ok' : 'open'
    }
    const LIST = '[role="listbox"][aria-label="블록 삽입"]'
    const listLabels = (run = evaluate) => run(`[...document.querySelectorAll('${LIST} [role="option"]')].map((o) => o.firstChild?.textContent?.trim() ?? '')`)
    const HEAD = 'h3:슬래시 제목^ | h2:토글 다^ | >p:다의 자식 | h2:제목 가^ | >p:가 아래 하나 | >p:가 아래 둘 | h2:제목 나^ | >p:나 아래'
    const TAIL = 'h3:보통 제목 | p:끝'

    const goto = async (page) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitHydrated('.ProseMirror', 20000)
      await waitFor(`!!document.querySelector('.blk-editor [data-block-id]') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
    }
    let other = null
    try {
      await goto(pageId)
      check('전제 — 본문이 섰다', await domIs('slash tg(tgc) h2a a1 a2 h2b b1 th^(thc) tabme plain tail'), await domShape())

      // ── ① 만드는 네 길 ──
      // ⓐ `/토글` — 토글 바로 뒤에 토글 제목 1 · 2 · 3 · `/토글제목3` → 빈 줄이 제목 3 의 토글 제목(빈 줄에서 만들면 담지 않는다).
      //   메뉴는 공백에서 닫히므로(슬래시 규칙 ⓐ) 라벨의 공백을 뺀 꼴로 붙여 친다.
      check('전제 — 빈 줄에 캐럿', await caretIn(ids.slash, 'end'))
      await typeText('/')
      await typeText('토글')
      await waitFor(`!!document.querySelector('${LIST}')`, 3000)
      const labels = await listLabels()
      check('★ `/토글` — 토글 바로 뒤에 토글 제목 1 · 2 · 3', JSON.stringify(labels.slice(0, 4)) === JSON.stringify(['토글 목록', '토글 제목 1', '토글 제목 2', '토글 제목 3']), JSON.stringify(labels))
      await snap('th1-slash-list.png')
      await typeText('제목3')
      check('전제 — `/토글제목3` 의 목록은 토글 제목 3 하나',
        await waitFor(`JSON.stringify([...document.querySelectorAll('${LIST} [role="option"]')].map((o) => o.firstChild?.textContent?.trim())) === '["토글 제목 3"]'`, 3000),
        JSON.stringify(await listLabels()))
      await key('Enter')
      check('★ `/토글제목3` — 그 줄이 제목 3 의 토글 제목', await waitFor(isToggleHeading(ids.slash, 3), 3000),
        await evaluate(`document.querySelector('${ROWB(ids.slash)}')?.innerHTML?.slice(0, 300) ?? '(없음)'`))
      await typeText('슬래시 제목')
      check('빈 줄에서 만든 토글 제목은 뒤 블록을 담지 않는다', await domIs('slash^ tg(tgc) h2a a1 a2 h2b b1 th^(thc) tabme plain tail'), await domShape())

      // ⓑ 제목 맨 앞의 `> ` — 그 수준의 토글 제목 · 뒤 형제를 같은 수준의 제목(제목 나) 앞까지 담는다
      check('전제 — 제목 가 맨 앞에 캐럿', await caretIn(ids.h2a, 'start'))
      for (const ch of '> ') await typeText(ch)
      check('★ `> ` — 제목 가가 토글 제목 2 가 되고 가 아래 둘을 담는다(제목 나 앞에서 멈춘다)',
        (await waitFor(isToggleHeading(ids.h2a, 2), 3000)) && (await domIs('slash^ tg(tgc) h2a^(a1 a2) h2b b1 th^(thc) tabme plain tail')), await domShape())

      // ⓒ 블록 메뉴 › 변환 › 토글 제목 2 — 나 아래를 담고 더 높은 제목(접는 제목 · 제목 1) 앞에서 멈춘다
      const picked = await pickTurnInto(ids.h2b, '토글 제목 2')
      check('★ 블록 메뉴 › 변환 › 토글 제목 2 를 누른다', picked === 'ok', picked)
      check('★ 바꾸기 — 제목 나가 토글 제목이 되고 나 아래를 담는다(제목 1 앞에서 멈춘다)',
        await domIs('slash^ tg(tgc) h2a^(a1 a2) h2b^(b1) th^(thc) tabme plain tail'), await domShape())

      // ⓓ 토글 맨 앞의 `## ` — 제목 2 의 토글 제목(자식 그대로)
      check('전제 — 토글 다 맨 앞에 캐럿', await caretIn(ids.tg, 'start'))
      for (const ch of '## ') await typeText(ch)
      check('★ `## ` — 토글이 제목 2 의 토글 제목이 되고 자식이 그대로다',
        (await waitFor(isToggleHeading(ids.tg, 2), 3000)) && (await domIs('slash^ tg^(tgc) h2a^(a1 a2) h2b^(b1) th^(thc) tabme plain tail')), await domShape())
      const created = `${HEAD} | h1:접는 제목^ | >p:접힌 글 | p:탭 | ${TAIL}`
      check('★ 서버 — 네 길로 만든 토글 제목(is_toggleable · 담은 자식)이 저장됐다', (await settled(created)) === created, await serverShape())

      // ── ② 접기 · 펼치기 · 새로 고침 · 화살표 자리 ──
      check('★ 화살표로 접는다 — 자식이 숨는다', (await setCollapsed(ids.th, true)) && !(await evaluate(visibleQ(ids.thc))))
      check('화살표가 따라온다(aria-expanded=false)', (await evaluate(`document.querySelector('${ARROW(ids.th)}')?.getAttribute('aria-expanded')`)) === 'false')
      check('★ 다시 누르면 펼친다', (await setCollapsed(ids.th, false)) && (await evaluate(visibleQ(ids.thc))))
      await setCollapsed(ids.th, true)
      await goto(pageId)
      check('★ 새로 고쳐도 토글 제목이고 접힌 채다 — 접힘은 이 기기가 기억한다(TG-1 · 문서에는 없다)',
        (await waitFor(`${isToggleHeading(ids.th, 1)} && ${collapsedQ(ids.th)}`, 5000))
          && (await evaluate(`document.querySelector('${ARROW(ids.th)}')?.getAttribute('aria-expanded')`)) === 'false',
        await domShape())
      await setCollapsed(ids.th, false)
      const align = await evaluate(`(() => {
          const lineOf = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getClientRects()[0] }
          const a = document.querySelector('${ARROW(ids.th)}').getBoundingClientRect()
          const first = lineOf(document.querySelector('${ROWB(ids.th)} > .blk-toggle-heading > h1.blk-text'))
          const plain = lineOf(document.querySelector('${ROWB(ids.plain)} > h3'))
          const para = lineOf(document.querySelector('${ROWB(ids.tail)} > p'))
          return { arrowMid: a.y + a.height / 2, lineMid: first.y + first.height / 2, plainLeft: plain.x, paraLeft: para.x, textLeft: first.x, arrowLeft: a.x }
        })()`)
      check('★ 화살표가 제목 첫 줄의 가운데에 선다(±4px)', Math.abs(align.arrowMid - align.lineMid) <= 4, JSON.stringify(align))
      check('★ 보통 제목의 왼쪽 끝은 문단과 같다(움직이지 않았다)', Math.abs(align.plainLeft - align.paraLeft) <= 1, JSON.stringify(align))

      // ── ③ 끄기 — 접혀 있던 자식은 바로 뒤 형제로(글의 차례가 같다) · 되돌리기 한 번에 원래대로 ──
      const textsBefore = JSON.stringify(await serverTexts())
      check('전제 — 접었다', await setCollapsed(ids.th, true))
      const off = await pickTurnIntoAtOnce(ids.th, '제목 1')
      check('★ 블록 메뉴 › 변환 › 제목 1 을 누른다', off === 'ok', off)
      await sleep(300)
      check('★ 올리자마자 눌러도 포커스가 편집기로 돌아온다 — `body` 에 남으면 Ctrl+Z 가 아무 일도 하지 않는다',
        await evaluate(`document.querySelector('.ProseMirror').contains(document.activeElement)`),
        await evaluate(`document.activeElement?.tagName + ' ' + document.activeElement?.className`))
      check('★ 끄기 — 접혀 있던 자식이 바로 뒤 형제로 올라와 보인다',
        (await domIs('slash^ tg^(tgc) h2a^(a1 a2) h2b^(b1) th thc tabme plain tail')) && (await evaluate(visibleQ(ids.thc))), await domShape())
      const lifted = `${HEAD} | h1:접는 제목 | p:접힌 글 | p:탭 | ${TAIL}`
      check('★ 서버 — 올렸다 · 글의 수와 차례가 같다', (await settled(lifted)) === lifted && JSON.stringify(await serverTexts()) === textsBefore, await serverShape())
      await key('z', MOD)
      check('★ 되돌리기 한 번 — 다시 토글 제목 · 자식이 안으로', await domIs('slash^ tg^(tgc) h2a^(a1 a2) h2b^(b1) th^(thc) tabme plain tail'), await domShape())
      check('서버도 원래대로', (await settled(created)) === created, await serverShape())

      // ── ④ Enter · Backspace · Tab ──
      check('전제 — 펼치고 접는 제목 끝에 캐럿', (await setCollapsed(ids.th, false)) && (await caretIn(ids.th, 'end')))
      await key('Enter')
      await typeText('엔터 자식')
      const enter1 = `${HEAD} | h1:접는 제목^ | >p:엔터 자식 | >p:접힌 글 | p:탭 | ${TAIL}`
      check('★ Enter(펼친 토글 제목의 끝) — 새 줄은 첫 자식 문단', (await settled(enter1)) === enter1, await serverShape())
      check('전제 — 접고 접는 제목 끝에 캐럿', (await setCollapsed(ids.th, true)) && (await caretIn(ids.th, 'end')))
      await key('Enter')
      await typeText('접힌 뒤')
      const enter2 = `${HEAD} | h1:접는 제목^ | >p:엔터 자식 | >p:접힌 글 | p:접힌 뒤 | p:탭 | ${TAIL}`
      check('★ Enter(접힌 토글 제목의 끝) — 새 줄은 다음 형제', (await settled(enter2)) === enter2, await serverShape())
      const fresh = await evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id]')].find((c) => c.firstElementChild?.textContent === '접힌 뒤')?.getAttribute('data-block-id') ?? null`)
      check('전제 — 접힌 뒤 맨 앞에 캐럿', fresh !== null && (await caretIn(fresh, 'start')))
      await key('Backspace')
      const merged = `${HEAD} | h1:접는 제목접힌 뒤^ | >p:엔터 자식 | >p:접힌 글 | p:탭 | ${TAIL}`
      check('★ Backspace(접힌 토글 제목 뒤 줄의 맨 앞) — 제목의 글과 합치고 자식은 그대로', (await settled(merged)) === merged, await serverShape())
      check('합친 뒤에도 접혀 있다', await evaluate(collapsedQ(ids.th)))
      check('전제 — 펼치고 탭 줄 끝에 캐럿', (await setCollapsed(ids.th, false)) && (await caretIn(ids.tabme, 'end')))
      await key('Tab')
      const tabbed = `${HEAD} | h1:접는 제목접힌 뒤^ | >p:엔터 자식 | >p:접힌 글 | >p:탭 | ${TAIL}`
      check('★ Tab — 토글 제목 바로 뒤 문단은 그 마지막 자식이 된다', (await settled(tabbed)) === tabbed, await serverShape())
      check('전제 — 끝 줄 끝에 캐럿', await caretIn(ids.tail, 'end'))
      await key('Tab')
      await sleep(300)
      // 화면(편집기 상태)으로 본다 — 서버는 몇백 ms 늦게 받아 "아직 그대로" 가 거짓 통과한다(반사실 ⓒ 에서 겪었다). 서버 쪽은 다음 Shift+Tab 의
      // `merged`(끝이 맨 위)가 본다.
      check('★ Tab — 보통 제목 밑으로는 들어가지 않는다',
        !(await evaluate(`!!document.querySelector('${ROWB(ids.plain)} > .blk-group')`)) && (await evaluate(`document.querySelector('${ROWB(ids.tail)}')?.parentElement?.closest('[data-block-id]') ?? null`)) === null,
        await domShape())
      check('전제 — 탭 줄 끝에 캐럿', await caretIn(ids.tabme, 'end'))
      await key('Tab', SHIFT)
      check('★ Shift+Tab — 다시 바로 뒤 형제로', (await settled(merged)) === merged, await serverShape())

      // ── ⑤ 찾기 — 접힌 토글 제목 안의 글로 가면 펼친다 ──
      check('전제 — 접었다', await setCollapsed(ids.th, true))
      for (let i = 0; i < 10 && !(await evaluate(`!!document.querySelector('[data-testid="find-bar"]')`)); i += 1) {
        await key('f', MOD)
        await waitFor(`!!document.querySelector('[data-testid="find-bar"]')`, 1500)
      }
      await waitFor(`document.activeElement?.getAttribute('data-testid') === 'find-input'`, 5000)
      await typeText('접힌 글')
      await key('Enter')
      check('★ 찾기 — 접힌 토글 제목 안의 글로 가면 펼친다', await waitFor(`!${collapsedQ(ids.th)} && ${visibleQ(ids.thc)}`, 4000),
        await evaluate(`document.querySelector('[data-testid="find-count"]')?.textContent ?? null`))
      await key('Escape')
      await waitFor(`!document.querySelector('[data-testid="find-bar"]')`, 3000)

      // ── ⑥ 두 참여자 — 둘 다 연 채 협업 서버가 끊긴 동안 이 탭은 슬래시 제목 밑에 자식을 넣고 다른 탭은 토글을 끈다 → 다시 붙어 합치면
      //    자식은 보통 제목 바로 뒤 형제로(글이 남는다). 끊김은 서버를 내려서 만든다 — 오프라인 흉내는 이미 열린 웹소켓을 끊지 못한다
      //    (`startCollabServer` 머리말 · 첫 판에서 이 탭의 자식이 그대로 서버에 닿았다).
      other = await openTab(`${BASE}/w/${workspaceId}/${pageId}`)
      check('전제 — 다른 탭이 같은 페이지를 연다(슬래시 제목은 자식 없는 토글 제목 3)',
        await other.waitFor(`${isToggleHeading(ids.slash, 3)} && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true' && !document.querySelector('${ROWB(ids.slash)} > .blk-group')`, 20000))
      await stopCollab()
      try {
        await send('Page.bringToFront') // 이 탭이 프레임을 받는다(`openTab` 머리말)
        check('전제 — 슬래시 제목 끝에 캐럿(끊긴 동안)', await caretIn(ids.slash, 'end'))
        await key('Enter')
        await typeText('동시 자식')
        await key('Tab')
        check('전제 — 이 탭에서는 동시 자식이 슬래시 제목의 자식이다', await waitFor(`!!document.querySelector('${ROWB(ids.slash)} > .blk-group > [data-block-id]')`, 3000), await domShape())

        // 다른 탭 — 글 맨 앞에서 `/제목3`(`/` 앞이 줄 시작이어야 열린다) → 보통 제목 3(토글을 끈다 · 글은 그대로)
        await other.send('Page.bringToFront')
        const box = await other.evaluate(`(() => { const e = document.querySelector('${ROWB(ids.slash)} > .blk-toggle-heading > h3'); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + 4, y: r.y + r.height / 2 } })()`)
        if (box === null) throw new Error('다른 탭에 슬래시 제목(토글 제목 3)이 없다')
        await other.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 })
        await other.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 })
        const home = { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36, nativeVirtualKeyCode: 36 }
        await other.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...home })
        await other.send('Input.dispatchKeyEvent', { type: 'keyUp', ...home })
        await sleep(100)
        await other.send('Input.insertText', { text: '/' })
        await sleep(60)
        await other.send('Input.insertText', { text: '제목3' })
        const otherList = await other.waitFor(`(() => { const o = document.querySelector('${LIST} [role="option"]'); return o?.firstChild?.textContent?.trim() === '제목 3' })()`, 3000)
        check('전제 — 다른 탭의 `/제목3` 목록', otherList, JSON.stringify(await listLabels(other.evaluate)))
        const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
        await other.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...enter })
        await other.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
        check('★ 다른 탭 — 토글을 껐다(보통 제목 3 · 글 그대로 · 자식 없음)',
          await other.waitFor(`(() => { const s = document.querySelector('${ROWB(ids.slash)}'); return !!s && s.querySelector(':scope > h3.blk-heading_3')?.textContent === '슬래시 제목' && !s.querySelector(':scope > .blk-group') })()`, 3000),
          await other.evaluate(`document.querySelector('${ROWB(ids.slash)}')?.outerHTML?.slice(0, 300) ?? '(없음)'`))
      } finally {
        await restartCollab()
        await send('Page.bringToFront').catch(() => undefined)
      }
      const converged = `h3:슬래시 제목 | p:동시 자식 | ${HEAD.slice('h3:슬래시 제목^ | '.length)} | h1:접는 제목접힌 뒤^ | >p:엔터 자식 | >p:접힌 글 | p:탭 | ${TAIL}`
      check('★ 다시 붙어 합치면 — 자식은 보통 제목 바로 뒤 형제로 올라온다(글이 남는다 · 서버)', (await settled(converged, 45000)) === converged, await serverShape())
      const afterSlash = `(() => { const s = document.querySelector('${ROWB(ids.slash)}')
          return !!s && !s.querySelector(':scope > .blk-group') && !!s.querySelector(':scope > h3.blk-heading_3') && s.nextElementSibling?.firstElementChild?.textContent === '동시 자식' })()`
      check('★ 두 탭이 같은 모양이다 — 다른 탭', await other.waitFor(afterSlash, 15000))
      await other.close()
      other = null
      check('★ 두 탭이 같은 모양이다 — 이 탭', await waitFor(afterSlash, 15000), await domShape())

      // ── ⑦ 끌어 넣기 — 접힌 토글 제목 안에 놓으면 펼치고 첫 자식이 된다 ──
      check('전제 — 접었다', await setCollapsed(ids.th, true))
      await evaluate(`document.querySelector('${ROWB(ids.th)}')?.scrollIntoView({ block: 'center' })`)
      await sleep(200)
      const thLine = await line(ids.th)
      await drag(ids.tail, thLine.x + 60, thLine.y + thLine.h * 0.75)
      check('★ 접힌 토글 제목 안에 놓으면 펼치고 첫 자식이 된다',
        await waitFor(`!${collapsedQ(ids.th)} && !!document.querySelector('${ROWB(ids.th)} > .blk-group > [data-block-id="${ids.tail}"]:first-child')`, 4000), await domShape())
      const dropped = `h3:슬래시 제목 | p:동시 자식 | ${HEAD.slice('h3:슬래시 제목^ | '.length)} | h1:접는 제목접힌 뒤^ | >p:끝 | >p:엔터 자식 | >p:접힌 글 | p:탭 | h3:보통 제목`
      check('서버 — 끝이 접는 제목의 첫 자식', (await settled(dropped)) === dropped, await serverShape())

      // ── ⑧ 공개 화면 — 토글과 같은 <details> · 요약 칸에 제목 · 처음엔 닫힘 · 누르면 열린다 ──
      const token = (await (await fetch(`${pagesUrl}/${pageId}/publish`, { method: 'PUT', headers: authed })).json()).token
      try {
        await send('Page.navigate', { url: `${BASE}/p/${token}` })
        await waitFor(`!!document.querySelector('[data-testid="public-body"]')`, 15000)
        const pub = await evaluate(`(() => {
            const ds = [...document.querySelectorAll('[data-testid="public-body"] details.pub-toggle-heading')]
            const th = ds.find((d) => d.querySelector(':scope > summary > h2')?.textContent?.startsWith('접는 제목'))
            return { count: ds.length, levels: ds.map((d) => d.dataset.level).join(','), open: th?.open ?? null, inner: th?.textContent ?? '', plain: !!document.querySelector('[data-testid="public-body"] h4.pub-heading_3') }
          })()`)
        check('★ 공개 화면 — 토글 제목 넷이 <details> · 요약 칸에 그 수준의 제목 · 처음엔 닫힘',
          pub.count === 4 && pub.levels === '2,2,2,1' && pub.open === false && pub.inner.includes('엔터 자식') && pub.plain, JSON.stringify(pub))
        await clickSelector(`[data-testid="public-body"] details.pub-toggle-heading[data-level="1"] > summary`)
        check('★ 누르면 열린다', await waitFor(`document.querySelector('[data-testid="public-body"] details.pub-toggle-heading[data-level="1"]')?.open === true`, 3000))
        await snap('th1-public.png')
      } finally {
        await fetch(`${pagesUrl}/${pageId}/publish`, { method: 'DELETE', headers: authed }).catch(() => undefined)
      }

      // ── ⑨ 사진 — 세 수준(펼침 · 접힘 · 빈 것) · 어두운 테마 · 폭 390 ──
      if (photos !== '') {
        const photoPage = await makePage(`토글 제목 사진 ${stamp}`)
        made.push(photoPage)
        const ph = Object.fromEntries(['h1', 'h1c', 'h2', 'h2c', 'h3', 'h3c', 'e1', 'e2', 'e3', 'plain', 'para'].map((k) => [k, randomUUID()]))
        await saveBody(photoPage, {
          blocks: [
            blk(ph.h1, 'heading_1', '토글 제목 1 — 펼침', [blk(ph.h1c, 'paragraph', '안의 글 하나')], TH),
            blk(ph.h2, 'heading_2', '토글 제목 2 — 접힘', [blk(ph.h2c, 'paragraph', '숨은 글')], TH),
            blk(ph.h3, 'heading_3', '토글 제목 3 — 펼침', [blk(ph.h3c, 'paragraph', '안의 글 셋')], TH),
            blk(ph.e1, 'heading_1', '빈 토글 제목 1', [], TH),
            blk(ph.e2, 'heading_2', '빈 토글 제목 2', [], TH),
            blk(ph.e3, 'heading_3', '빈 토글 제목 3', [], TH),
            blk(ph.plain, 'heading_2', '보통 제목 2(왼쪽 끝 비교)'),
            blk(ph.para, 'paragraph', '보통 문단(왼쪽 끝 비교)'),
          ],
        })
        const theme = await evaluate(`document.documentElement.dataset.theme ?? null`)
        try {
          await goto(photoPage)
          await setCollapsed(ph.h2, true)
          await snap('th1-levels-light.png')
          await evaluate(`document.documentElement.dataset.theme = 'dark'`)
          await snap('th1-levels-dark.png')
          await evaluate(theme === null ? `delete document.documentElement.dataset.theme` : `document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
          await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
          await goto(photoPage)
          await setCollapsed(ph.h2, true)
          await snap('th1-levels-390.png')
        } finally {
          await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
          await evaluate(theme === null ? `delete document.documentElement.dataset.theme` : `document.documentElement.dataset.theme = ${JSON.stringify(theme)}`).catch(() => undefined)
        }
      }
    } finally {
      await send('Network.emulateNetworkConditions', { offline: false, latency: Math.max(0, E2E_NET_LATENCY), downloadThroughput: -1, uploadThroughput: -1 }).catch(() => undefined)
      if (other !== null) await other.close().catch(() => undefined)
      for (const one of made) await fetch(`${pagesUrl}/${one}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
