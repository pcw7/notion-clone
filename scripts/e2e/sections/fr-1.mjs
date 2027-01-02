import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    afterFocusTimer, authed, BASE, block, browseAs, check, click, clickCaret, clickSelector, createUser, ctx, evaluate, joinAs, key, line, MOD,
    openTab, pressEnter, readBody, rect, same, saveBody, sectionIf, sectionThrew, send, session, SHIFT, snap, tabs, textRun, typeText,
    waitFor, workspaceId,
  } = e2e

  if (sectionIf('페이지 안 바꾸기 (FR-1 · F-07-05)')) { try {
    // 찾기 막대의 바꾸기 줄 — 하나 바꾸고 다음 · 모두(되돌리기 한 번) · 접힌 토글 · 코드 블록 · 서식 · 대소문자 · 키보드만 · 둘째 탭 · 390px ·
    // 제안 모드(꺼짐 · 까닭 · 제안 걸린 것 건너뛰기) · 잠김(줄이 사라진다) · 볼 수만 있는 사람. 자기 데이터를 스스로 만든다.
    const stamp = Date.now().toString(36)
    const from = `옛말${stamp}`
    const to = `새말${stamp}`
    const eng = `apple${stamp}`
    const made = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `바꾸기 ${stamp}` }) })
    const page = (await made.json()).page.id
    const rid = { a: randomUUID(), t: randomUUID(), inside: randomUUID(), code: randomUUID(), bold: randomUUID(), en: randomUUID() }
    await saveBody(page, {
      blocks: [
        block(rid.a, 'paragraph', `첫 ${from} 줄 ${from}`),
        block(rid.t, 'toggle', '접히는 토글', [block(rid.inside, 'paragraph', `토글 안의 ${from}`)]),
        { ...block(rid.code, 'code', `${from} = 1\n${from}`), properties: { language: 'plain text' } },
        { ...block(rid.bold, 'paragraph', ''), title: [textRun(`굵게 ${from}`, { bold: true })] },
        block(rid.en, 'paragraph', `${eng} A${eng.slice(1)} ${eng.toUpperCase()}`),
      ],
    })
    const own = (id) => `document.querySelector('[data-block-id="${id}"] > *:first-child')`
    const textOf = () => evaluate(`JSON.stringify([${Object.values(rid).map((id) => `${own(id)}?.textContent ?? null`).join(', ')}])`)
    const texts = async () => JSON.parse(await textOf())
    const bodyIs = (f) => `(() => { const all = document.querySelector('.blk-editor')?.textContent ?? ''; return ${f} })()`
    const countOf = (word) => `all.split(${JSON.stringify(word)}).length - 1`
    const q = (id) => `document.querySelector('[data-testid="${id}"]')`
    const counterIs = (text) => `${q('find-count')}?.textContent === ${JSON.stringify(text)}`
    const statusIs = (text) => `${q('replace-status')}?.textContent === ${JSON.stringify(text)}`
    const activeIs = (id) => `document.activeElement?.getAttribute('data-testid') === ${JSON.stringify(id)}`
    const state = () => evaluate(`JSON.stringify({ count: ${q('find-count')}?.textContent ?? null, status: ${q('replace-status')}?.textContent ?? null,
        active: document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? null,
        text: document.querySelector('.blk-editor')?.textContent?.slice(0, 300) })`)
    const openFind = async () => {
      for (let i = 0; i < 10 && !(await evaluate(`!!${q('find-bar')}`)); i += 1) {
        await key('f', MOD)
        await waitFor(`!!${q('find-bar')}`, 1500)
      }
      await waitFor(activeIs('find-input'), 3000)
    }
    const expand = async () => {
      if (!(await evaluate(`!!${q('replace-row')}`))) await clickSelector('[data-testid="find-replace-toggle"]')
      await waitFor(`!!${q('replace-row')}`, 3000)
    }
    const fill = async (id, value) => {
      await evaluate(`(() => { const e = ${q(id)}; e.focus(); e.select() })()`)
      await typeText(value)
    }
    const online = () => waitFor(`!!document.querySelector('[data-block-id="${rid.en}"]') && document.querySelector('section[aria-label="본문"]')?.dataset.online === 'true'`, 15000)
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await online()
    }

    await open()
    for (let i = 0; i < 5 && (await evaluate(`document.querySelector('[data-block-id="${rid.t}"]')?.getAttribute('data-collapsed') ?? null`)) !== 'true'; i += 1) {
      const arrowAt = await rect(`[data-block-id="${rid.t}"] .blk-toggle-arrow`)
      await click(arrowAt.x + arrowAt.w / 2, arrowAt.y + arrowAt.h / 2)
      await waitFor(`document.querySelector('[data-block-id="${rid.t}"]')?.getAttribute('data-collapsed') === 'true'`, 2000)
    }

    // ① 키보드만 — Ctrl+F · 검색어 · Shift+Tab 으로 접기 단추 · Enter 로 편다
    await openFind()
    await typeText(from)
    check('전제 — 매칭은 여섯(접힌 토글 안 · 코드 블록 · 굵은 글까지)', await waitFor(counterIs('1/6'), 8000), await state())
    await key('Tab', SHIFT)
    const onToggle = await waitFor(activeIs('find-replace-toggle'), 3000)
    await pressEnter()
    check('★ 키보드만 — Shift+Tab 으로 접기 단추 · Enter 로 바꾸기 줄을 편다(aria-expanded)',
      onToggle && (await waitFor(`!!${q('replace-row')} && ${q('find-replace-toggle')}?.getAttribute('aria-expanded') === 'true'`, 3000)), await state())
    const order = []
    for (let i = 0; i < 6; i += 1) {
      await key('Tab')
      order.push(await evaluate(`document.activeElement?.getAttribute('data-testid') ?? null`))
    }
    check('Tab 차례는 보이는 차례 — 찾기 · Aa · 이전 · 다음 · 닫기 · 바꿀 말',
      same(order, ['find-input', 'find-case', 'find-prev', 'find-next', 'find-close', 'replace-input']), JSON.stringify(order))

    // ② 하나 바꾸고 다음으로
    await typeText(to)
    await snap('fr1-1-bar.png')
    await key('Enter')
    check('★ 바꿀 말에서 Enter — 지금 것 하나를 바꾸고 다음으로 · 포커스는 입력에 · 말은 없다',
      await waitFor(`${own(rid.a)}?.textContent === ${JSON.stringify(`첫 ${to} 줄 ${from}`)} && ${counterIs('1/5')} && ${activeIs('replace-input')} && ${statusIs('')}`, 5000), await state())
    await key('Tab')
    await pressEnter()
    const second = await waitFor(`${own(rid.a)}?.textContent === ${JSON.stringify(`첫 ${to} 줄 ${to}`)} && ${counterIs('1/4')}`, 5000)
    check('★ "바꾸기" 단추도 같다 — 다음 매칭이 접힌 토글 안이면 펼친다 · 포커스는 단추에',
      second && (await waitFor(`${activeIs('replace-one')} && document.querySelector('[data-block-id="${rid.t}"]')?.getAttribute('data-collapsed') !== 'true'
          && ${own(rid.inside)}.getBoundingClientRect().height > 0`, 5000)), await state())

    // ③ 모두 — 거래 하나 · 접힌 토글 · 코드 블록 · 굵게
    await key('Tab')
    await pressEnter()
    check('★ 모두 바꾸기 — "4개를 바꿨습니다" · 토글 안 · 코드 블록까지 · 포커스는 단추에(0건이어도 body 로 떨어지지 않는다)',
      await waitFor(`${statusIs('4개를 바꿨습니다')} && ${counterIs('0/0')} && ${bodyIs(`${countOf(from)} === 0 && ${countOf(to)} === 6`)}
          && ${activeIs('replace-all')} && ${q('replace-all')}.getAttribute('aria-disabled') === 'true' && !${q('replace-all')}.disabled`, 5000), await state())
    check('★ 새 글자는 첫 글자의 서식을 물려받는다(굵게)',
      await evaluate(`[...${own(rid.bold)}.querySelectorAll('strong')].map((e) => e.textContent).join('') === ${JSON.stringify(`굵게 ${to}`)}`),
      String(await evaluate(`${own(rid.bold)}?.innerHTML`)))
    await snap('fr1-2-all.png')

    // ④ Ctrl+Z 한 번 — 모두 바꾸기만 돌아오고 하나씩 바꾼 것은 남는다 · 다시 실행
    await key('Escape')
    await waitFor(`!${q('find-bar')} && !!document.activeElement?.closest('.blk-editor')`, 3000)
    await key('z', MOD)
    check('★ Ctrl+Z 한 번에 모두 바꾸기가 전부 돌아온다(하나씩 바꾼 둘은 남는다)',
      await waitFor(bodyIs(`${countOf(from)} === 4 && ${countOf(to)} === 2`), 5000), await textOf())
    await key('z', MOD | SHIFT)
    await waitFor(bodyIs(`${countOf(to)} === 6`), 5000)
    let saved = ''
    for (let i = 0; i < 40; i += 1) {
      saved = JSON.stringify((await readBody(page)).doc)
      if (!saved.includes(from) && saved.includes(to)) break
      await sleep(250)
    }
    await open()
    check('★ 새로고침 뒤에도 남는다',
      !saved.includes(from) && (await waitFor(bodyIs(`${countOf(from)} === 0`), 5000)) && (await texts())[0] === `첫 ${to} 줄 ${to}`, await textOf())

    // ⑤ 대소문자
    await openFind()
    await typeText(eng)
    const loose = await waitFor(counterIs('1/3'), 5000)
    await clickSelector('[data-testid="find-case"]')
    check('★ "Aa" 를 켜면 그대로 비교한다(1/3 → 1/1 · aria-pressed)',
      loose && (await waitFor(`${counterIs('1/1')} && ${q('find-case')}.getAttribute('aria-pressed') === 'true'`, 5000)), await state())
    await expand()
    await fill('replace-input', `배${stamp}`)
    await clickSelector('[data-testid="replace-all"]')
    check('★ 켠 채 모두 바꾸면 대소문자가 같은 것만',
      await waitFor(`${own(rid.en)}?.textContent === ${JSON.stringify(`배${stamp} A${eng.slice(1)} ${eng.toUpperCase()}`)}`, 5000), await textOf())
    await key('Escape')
    await openFind()
    check('닫았다 열면 "Aa" 는 꺼져 있고 바꾸기 줄은 접혀 있다',
      await evaluate(`${q('find-case')}.getAttribute('aria-pressed') === 'false' && !${q('replace-row')}`), await state())

    // ⑥ 둘째 탭 — 남의 화면에도 온다
    const tab = await openTab(`${BASE}/w/${workspaceId}/${page}`)
    try {
      await tab.waitFor(`document.querySelector('.blk-editor')?.textContent.includes(${JSON.stringify(to)}) && document.querySelector('section[aria-label="본문"]')?.dataset.online === 'true'`, 15000)
      await send('Page.bringToFront')
      await fill('find-input', to)
      await expand()
      await fill('replace-input', `셋째${stamp}`)
      await clickSelector('[data-testid="replace-all"]')
      check('★ 둘째 탭에도 모두 바꾼 것이 온다',
        await tab.waitFor(`(() => { const all = document.querySelector('.blk-editor')?.textContent ?? ''; return ${countOf(`셋째${stamp}`)} === 6 && ${countOf(to)} === 0 })()`, 10000),
        String(await tab.evaluate(`document.querySelector('.blk-editor')?.textContent`)))
    } finally {
      await send('Target.closeTarget', { targetId: tabs.at(-1).targetId }).catch(() => undefined)
      tabs.pop()?.ws.close()
      await send('Page.bringToFront')
    }

    // ⑦ 390px — 두 줄이 화면 안에 있고 가려지지 않는다
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await fill('find-input', `셋째${stamp}`)
      await expand()
      await sleep(300)
      const covered = await evaluate(`JSON.stringify(['find-replace-toggle', 'find-input', 'find-case', 'find-close', 'replace-input', 'replace-one', 'replace-all'].filter((id) => {
          const e = document.querySelector('[data-testid="' + id + '"]'); const r = e.getBoundingClientRect()
          return r.left < 0 || r.right > innerWidth || r.top < 0 || r.width < 8 || !e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        }))`)
      check('★ 폭 390 — 두 줄의 모든 것이 화면 안에 있고 가려지지 않는다', covered === '[]', covered)
      await snap('fr1-3-390.png')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
    await key('Escape')

    // ⑧ 제안 모드 — 줄이 꺼지고 까닭 · 제안이 걸린 것은 건너뛴다
    const third = `셋째${stamp}`
    const suggest = async (on) => {
      for (let i = 0; i < 4 && !(await evaluate(`!!${q('suggestion-mode-pill')} === ${on}`)); i += 1) {
        await key('s', MOD | SHIFT | 1)
        await waitFor(`!!${q('suggestion-mode-pill')} === ${on}`, 2000)
      }
      await waitFor(`(document.querySelector('.blk-editor')?.dataset.suggesting === 'true') === ${on}`, 3000)
    }
    // 막대를 닫으면 편집기가 포커스를 받는다 — 그 타이머가 돌기 전에 누르면 캐럿이 찾은 말의 선택으로 되돌아간다(20판 중 6판)
    await afterFocusTimer()
    const boldLine = await line(rid.bold)
    await clickCaret(boldLine.x + 4, boldLine.y + boldLine.h / 2, `document.querySelector('.blk-editor [data-block-id="${rid.bold}"]')`)
    await key('End')
    await suggest(true)
    await typeText(` ${third}`)
    check('전제 — 제안 모드에서 친 말이 본문에 있다', await waitFor(bodyIs(`${countOf(third)} === 7`), 5000),
      `${await state()} ${await evaluate(`JSON.stringify({ suggesting: document.querySelector('.blk-editor')?.dataset.suggesting ?? null, sel: document.getSelection()?.anchorNode?.textContent?.slice(0, 40) ?? null })`)}`)
    await openFind()
    await fill('find-input', third)
    await expand()
    const before = await textOf()
    await clickSelector('[data-testid="replace-all"]')
    await sleep(200)
    check('★ 제안 모드 — 바꾸기 줄이 꺼지고 까닭을 말한다 · 눌러도 그대로',
      (await evaluate(`${statusIs('제안 모드에서는 바꿀 수 없습니다')} && ${q('replace-input')}.readOnly && ${q('replace-all')}.getAttribute('aria-disabled') === 'true'
          && ${q('replace-one')}.getAttribute('aria-disabled') === 'true' && ${activeIs('replace-all')}`)) && (await textOf()) === before, await state())
    await suggest(false)
    await fill('replace-input', `넷째${stamp}`)
    await clickSelector('[data-testid="replace-all"]')
    check('★ 제안이 걸린 글자는 건너뛰고 알린다',
      await waitFor(`${statusIs('6개를 바꿨습니다 · 제안이 걸린 1개는 그대로입니다')} && ${bodyIs(`${countOf(third)} === 1`)}`, 5000), await state())
    await clickSelector('[data-testid="replace-one"]')
    check('★ 지금 것이 제안에 걸려 있으면 "바꿀 수 없습니다" — 글은 그대로',
      await waitFor(`${statusIs('제안이 걸린 글자는 바꿀 수 없습니다')} && ${bodyIs(`${countOf(third)} === 1`)}`, 5000), await state())

    // ⑨ 여는 동안 잠기면 바꾸기 줄이 사라지고 찾기는 남는다 · 포커스는 찾는 입력으로
    const lockUrl = `${BASE}/api/workspaces/${workspaceId}/pages/${page}/lock`
    await evaluate(`${q('replace-input')}.focus()`)
    try {
      const locked = await fetch(lockUrl, { method: 'PUT', headers: authed })
      check('★ 막대를 연 채 잠기면 바꾸기가 사라지고 찾기는 남는다 · 포커스는 body 로 떨어지지 않는다',
        locked.ok && (await waitFor(`!${q('replace-row')} && !${q('find-replace-toggle')} && !!${q('find-input')} && ${activeIs('find-input')}`, 15000)),
        `${locked.status} ${await state()}`)
    } finally {
      await fetch(lockUrl, { method: 'DELETE', headers: authed })
    }

    // ⑩ 볼 수만 있는 사람 — 줄이 없다
    const viewer = await joinAs(workspaceId, await createUser(`바꾸기 손님 ${stamp}`), 'guest')
    const granted = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${page}/access`, {
      method: 'POST', headers: authed, body: JSON.stringify({ action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' }),
    })
    try {
      await browseAs(viewer.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-block-id="${rid.en}"]') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false'`, 15000)
      await openFind()
      await typeText(third)
      check('★ 볼 수만 있는 사람 — 찾기는 되고 바꾸기는 없다',
        granted.ok && (await waitFor(`${counterIs('1/1')} && !${q('find-replace-toggle')} && !${q('replace-row')}`, 5000)), await state())
    } finally {
      await browseAs(session)
    }

    // ⑪ 많은 글 — 표시 상한(1,000)을 넘어도 전부 · 한 문단의 매칭 **사이**에 달린 코멘트는 떨어지지 않는다 · 서버의 문서도 같다 · 되돌리기 한 번
    const many = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `많이 바꾸기 ${stamp}` }) })).json()).page.id
    const noted = randomUUID()
    await saveBody(many, {
      blocks: [block(noted, 'paragraph', `${from} 사이말 ${from}`), ...Array.from({ length: 60 }, () => block(randomUUID(), 'paragraph', Array(25).fill(from).join(' ')))],
    })
    const { loadDocState } = await import(new URL('../../../src/lib/collab/doc-store.ts', import.meta.url).href)
    const { BODY_FRAGMENT } = await import(new URL('../../../src/lib/collab/ydoc.ts', import.meta.url).href)
    const { textRangeAnchor, resolveTextRangeAnchor } = await import(new URL('../../../src/lib/comment/anchor.ts', import.meta.url).href)
    const serverDoc = async () => (await loadDocState(ctx, many)).value.ydoc
    const anchor = textRangeAnchor(await serverDoc(), noted, from.length + 1, from.length + 4)
    const talk = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${many}/discussions`, {
      method: 'POST', headers: authed, body: JSON.stringify({ action: 'open', blockId: noted, anchor, richText: [textRun('사이에 단 코멘트')] }),
    })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${many}` })
    await waitFor(`!!document.querySelector('[data-block-id="${noted}"]') && document.querySelector('section[aria-label="본문"]')?.dataset.online === 'true'`, 15000)
    await openFind()
    await typeText(from)
    await waitFor(`${q('find-count')}?.textContent.startsWith('1/1000')`, 8000)
    await expand()
    await fill('replace-input', to)
    await evaluate(`(() => { const s = ${q('replace-status')}; const t = performance.now(); ${q('replace-all')}.addEventListener('click', () => { window.__fr1 = null }, { once: true, capture: true })
        new MutationObserver((_, o) => { window.__fr1 = Math.round(performance.now() - window.__fr1at); o.disconnect() }).observe(s, { childList: true, characterData: true, subtree: true })
        ${q('replace-all')}.addEventListener('pointerdown', () => { window.__fr1at = performance.now() }, { once: true, capture: true }); return t })()`)
    await clickSelector('[data-testid="replace-all"]')
    const allDone = await waitFor(`${statusIs('1,502개를 바꿨습니다')} && ${bodyIs(`${countOf(from)} === 0 && ${countOf(to)} === 1502`)}`, 15000)
    const took = await evaluate('window.__fr1 ?? null')
    let kept = null
    let left = -1
    for (let i = 0; i < 40 && left !== 0; i += 1) {
      const ydoc = await serverDoc()
      left = ydoc.getXmlFragment(BODY_FRAGMENT).toString().split(from).length - 1
      kept = resolveTextRangeAnchor(ydoc, noted, anchor)
      if (left !== 0) await sleep(250)
    }
    check('★ 1,502개를 한 번에 — 표시 상한을 넘어도 전부 · 매칭 사이의 코멘트는 그 글에 남는다(서버의 문서)',
      talk.ok && allDone && left === 0 && kept?.text === '사이말', JSON.stringify({ talk: talk.status, allDone, left, kept, took }))
    console.log(`  · 1,502개 모두 바꾸기 ${took}ms`)
    await key('Escape')
    await waitFor(`!${q('find-bar')} && !!document.activeElement?.closest('.blk-editor')`, 3000)
    await key('z', MOD)
    check('★ Ctrl+Z 한 번에 1,502개가 전부 돌아온다', await waitFor(bodyIs(`${countOf(from)} === 1502 && ${countOf(to)} === 0`), 15000), await state())
  } catch (thrown) { await sectionThrew(thrown) } }
}
