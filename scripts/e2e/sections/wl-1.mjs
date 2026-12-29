import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, click, clickSelector, evaluate, fulfillPaused, key, line, makePage, pausedCount, readBody, releasePaused, saveBody,
    sectionIf, sectionThrew, send, setDark, snap, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('`[[` · `+` 페이지 링크 (WL-1 · F-01-03)')) { try {
    // 정본 §3.4 [보강 WL-1]. `[[` · `+` 로 넣기 → `]]` → 글로 남는 것들 → 새 페이지 → 늦은 답 → 제안 모드 → 375px. 스스로 데이터를 만든다.
    const stamp = Date.now() % 1000000
    const first = `위키 대상 ${stamp}`
    const second = `위키 둘째 ${stamp}`
    await makePage(second)
    await makePage(first)
    const pageId = await makePage(`위키 링크를 거는 곳 ${stamp}`)
    const ids = Object.fromEntries(
      ['wiki', 'arrow', 'click', 'close', 'open', 'plus', 'sum', 'one', 'bare', 'esc', 'todo', 'create', 'held', 'suggest', 'long'].map((name) => [name, randomUUID()]),
    )
    const block = (id, text) => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })
    const long = '긴 줄의 끝에서 여는 메뉴 '.repeat(2).trim()
    await saveBody(pageId, { blocks: Object.entries(ids).map(([name, id]) => block(id, name === 'long' ? long : name === 'todo' ? '' : `${name} 줄 `)) })

    const LIST = '[role="listbox"][aria-label="페이지 링크"]'
    const AT = '[role="listbox"][aria-label="멘션"]'
    const NEW = `${LIST} [data-testid="mention-new-page"]`
    const CONTENT = (id) => `.blk-editor [data-block-id="${id}"] > *:first-child`
    const textIn = (id) => evaluate(`document.querySelector('${CONTENT(id)}')?.textContent ?? '(없음)'`)
    const chipIn = (id) => evaluate(`[...document.querySelectorAll('${CONTENT(id)} .blk-mention-page')].map((c) => c.textContent).join('|')`)
    const blockCount = () => evaluate(`document.querySelectorAll('.blk-editor [data-block-id]').length`)
    const rows = () => evaluate(`JSON.stringify([...document.querySelectorAll('${LIST} [role="option"]')].map((o) => o.textContent))`)
    const listed = () => evaluate(`!!document.querySelector('${LIST}')`)
    const answered = () => waitFor(`document.querySelector('${LIST}')?.getAttribute('aria-busy') === 'false'`, 8000)
    const selectedIs = (part) => waitFor(`(document.querySelector('${LIST} [role="option"][aria-selected="true"]')?.textContent ?? '').includes(${JSON.stringify(part)})`, 8000)
    const children = async () => (await api('GET', `/pages?parent=${pageId}`)).body.pages
    /** 한 글자씩 — 여러 글자를 한 번에 넣으면 붙여넣기로 보고 열지 않는다. */
    const typeChars = async (text) => {
      for (const ch of text) await typeText(ch)
    }
    const caretAtEnd = async (id) => {
      await evaluate(`document.querySelector('${CONTENT(id)}')?.scrollIntoView({ block: 'center' })`)
      // 연 직후에는 End 가 먹지 않을 때가 있다 — 캐럿이 줄 끝인지 보고 친다
      const atEnd = `(() => { const s = getSelection(); const el = document.querySelector('${CONTENT(id)}')
        if (!el || !s.focusNode || !el.contains(s.focusNode)) return false
        const rest = document.createRange(); rest.selectNodeContents(el); rest.setStart(s.focusNode, s.focusOffset); return rest.toString() === '' })()`
      for (let i = 0; i < 5; i += 1) {
        const box = await line(id)
        await click(box.x + 4, box.y + box.h / 2)
        await key('End')
        await sleep(300)
        if (await evaluate(atEnd)) return
      }
    }
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
      await waitHydrated('[data-testid="suggestion-mode-toggle"]', 20000)
    }
    await open()

    // ① `[[` — 빈칸 든 제목 · 페이지만 · Enter
    await caretAtEnd(ids.wiki)
    await typeChars(`[[${first}`)
    check('★ `[[` 는 "페이지 링크" 목록을 연다 · 빈칸을 쳐도 닫지 않는다', await selectedIs(first), await rows())
    await answered()
    check('사람 줄은 없다 · 새 페이지 줄은 맨 끝', await evaluate(`(() => { const t = [...document.querySelectorAll('${LIST} [role="option"]')].map((o) => o.textContent)
      return t.every((x) => !x.startsWith('사람')) && t.at(-1) === ${JSON.stringify(`새 페이지 「${first}」`)} })()`), await rows())
    await key('Enter')
    check('★ Enter — `[[` 와 친 글이 모두 지워지고 멘션이 선다',
      await waitFor(`document.querySelector('${CONTENT(ids.wiki)}')?.textContent === ${JSON.stringify(`wiki 줄 ${first} `)}`, 5000) && (await chipIn(ids.wiki)) === first, await textIn(ids.wiki))

    // ② 화살표 · 클릭
    await caretAtEnd(ids.arrow)
    await typeChars('[[위키 ')
    await answered()
    await waitFor(`document.querySelectorAll('${LIST} [role="option"]').length >= 3`, 8000)
    const wanted = await evaluate(`document.querySelectorAll('${LIST} [role="option"]')[1].lastElementChild.textContent`)
    await key('ArrowDown')
    await key('Enter')
    check('★ ↓ Enter — 둘째 줄의 페이지', await waitFor(`document.querySelector('${CONTENT(ids.arrow)} .blk-mention-page')?.textContent === ${JSON.stringify(wanted)}`, 5000), await textIn(ids.arrow))
    await caretAtEnd(ids.click)
    await typeChars(`[[${second}`)
    await answered()
    await selectedIs(second)
    await clickSelector(`${LIST} [role="option"]`)
    check('★ 눌러서 넣는다', await waitFor(`document.querySelector('${CONTENT(ids.click)} .blk-mention-page')?.textContent === ${JSON.stringify(second)}`, 5000), await textIn(ids.click))

    // ③ `]]` — 꼭 맞으면 넣고, 아니면 글
    await caretAtEnd(ids.close)
    await typeChars(`[[${first}`)
    await selectedIs(first)
    await answered()
    await typeChars(']]')
    check('★ `]]` — 첫 후보의 제목이 꼭 같으면 멘션으로 바뀐다',
      await waitFor(`document.querySelector('${CONTENT(ids.close)}')?.textContent === ${JSON.stringify(`close 줄 ${first} `)}`, 5000) && (await chipIn(ids.close)) === first, await textIn(ids.close))
    await caretAtEnd(ids.open)
    await typeChars('[[위키 ')
    await answered()
    await typeChars(']]')
    await sleep(600)
    check('★ `]]` — 꼭 맞지 않으면 친 글이 남는다', (await textIn(ids.open)) === 'open 줄 [[위키 ]]' && !(await listed()), await textIn(ids.open))

    // ④ `+`
    await caretAtEnd(ids.plus)
    await typeChars('+위키')
    await answered()
    await waitFor(`document.querySelectorAll('${LIST} [role="option"]').length >= 3`, 8000)
    await key('Enter')
    check('★ `+` 로 넣는다', await waitFor(`!!document.querySelector('${CONTENT(ids.plus)} .blk-mention-page')`, 5000) && !(await textIn(ids.plus)).includes('+'), await textIn(ids.plus))

    for (const [name, typed] of [['sum', '1 + 2'], ['one', '+1'], ['bare', '+']]) {
      await caretAtEnd(ids[name])
      const before = await blockCount()
      await typeChars(typed)
      if (typed === '+') check('전제: `+` 만 치면 목록이 열려 있다', await waitFor(`!!document.querySelector('${LIST}')`, 5000))
      await key('Enter')
      const split = await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length === ${before + 1}`, 5000)
      check(`★ \`${typed}\` Enter — 글로 남고 줄이 나뉜다`, split && (await textIn(ids[name])) === `${name} 줄 ${typed}` && !(await listed()), await textIn(ids[name]))
    }

    // ⑤ Esc 는 친 글을 남긴다
    await caretAtEnd(ids.esc)
    await typeChars('[[위키')
    await waitFor(`!!document.querySelector('${LIST}')`, 5000)
    await key('Escape')
    check('★ Esc — 목록만 닫고 친 글은 남는다', await waitFor(`!document.querySelector('${LIST}')`, 3000) && (await textIn(ids.esc)) === 'esc 줄 [[위키', await textIn(ids.esc))

    // ⑥ 마크다운 단축과 부딪히지 않는다
    await caretAtEnd(ids.todo)
    await typeChars('[] ')
    check('★ `[] ` 는 여전히 할 일이 된다', await waitFor(`!!document.querySelector('.blk-editor [data-block-id="${ids.todo}"] [data-block-type="to_do"], .blk-editor [data-block-id="${ids.todo}"] .blk-to_do')`, 5000),
      await evaluate(`document.querySelector('.blk-editor [data-block-id="${ids.todo}"]')?.outerHTML.slice(0, 200)`))

    // ⑦ 새 페이지
    const made = `새로 만드는 문서 ${stamp}`
    await caretAtEnd(ids.create)
    await typeChars(`[[${made}`)
    await answered()
    check('★ 맞는 페이지가 없으면 새 페이지 줄만 — "없습니다" 는 말하지 않는다',
      (await rows()) === JSON.stringify([`새 페이지 「${made}」`]) && !(await evaluate(`document.querySelector('${LIST}').textContent.includes('없습니다')`)), await rows())
    await snap('wl1-new-light.png')
    await setDark(true)
    await snap('wl1-new-dark.png')
    await setDark(false)
    await key('Enter')
    check('★ 그 자리에 새 페이지의 멘션이 선다',
      await waitFor(`document.querySelector('${CONTENT(ids.create)}')?.textContent === ${JSON.stringify(`create 줄 ${made} `)}`, 10000), await textIn(ids.create))
    const child = (await children()).filter((p) => p.title === made)
    check('★ 이 페이지의 하위 페이지가 하나 만들어졌다', child.length === 1, JSON.stringify(child))
    const childId = child[0]?.id
    check('★ 본문에 하위 페이지 줄이 생긴다', await waitFor(`!!document.querySelector('.blk-editor [data-block-id="${childId}"]')`, 8000))
    let saved = ''
    for (let i = 0; i < 40 && !saved.includes(`"page":{"id":"${childId}"}`); i += 1) {
      saved = JSON.stringify((await readBody(pageId)).doc.blocks)
      await sleep(150)
    }
    check('★ 저장된 멘션이 그 페이지를 가리킨다', saved.includes(`"page":{"id":"${childId}"}`), saved.slice(0, 200))
    await open()
    check('★ 새로 읽어도 제목 칩이다', await waitFor(`document.querySelector('${CONTENT(ids.create)} .blk-mention-page')?.textContent === ${JSON.stringify(made)}`, 10000), await textIn(ids.create))

    // ⑧ 답이 오기 전의 Enter 는 새 페이지를 만들지 않는다
    const never = `만들면 안 됨 ${stamp}`
    const count = (await children()).length
    await caretAtEnd(ids.held)
    await send('Network.setBypassServiceWorker', { bypass: true })
    await send('Fetch.enable', { patterns: [{ urlPattern: `*/api/workspaces/${workspaceId}/mention-candidates*`, requestStage: 'Request' }] })
    try {
      await typeChars(`[[${never}`)
      await waitFor(`!!document.querySelector('${NEW}')`, 5000)
      await key('Enter')
      for (let i = 0; i < 100 && pausedCount() === 0; i += 1) await sleep(50)
      check('전제: 후보 요청을 붙잡았다', pausedCount() > 0 && (await evaluate(`document.querySelector('${LIST}')?.getAttribute('aria-busy') === 'true'`)))
      await key('ArrowDown')
      await key('Enter')
      await sleep(1000)
      await releasePaused()
    } finally {
      await releasePaused().catch(() => undefined)
      await send('Fetch.disable').catch(() => undefined)
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
    }
    await answered()
    await sleep(1500)
    check('★ 늦게 온 답에 기억해 둔 Enter 가 페이지를 만들지 않는다 · 친 글도 그대로',
      (await children()).length === count && (await textIn(ids.held)) === `held 줄 [[${never}` && (await listed()), `${(await children()).length}/${count} ${await textIn(ids.held)}`)
    await key('Escape')

    // 후보를 못 물어도(500) 눌러서는 만들 수 있지만 Enter 로 저절로는 만들지 않는다
    await caretAtEnd(ids.held)
    await send('Network.setBypassServiceWorker', { bypass: true })
    await send('Fetch.enable', { patterns: [{ urlPattern: `*/api/workspaces/${workspaceId}/mention-candidates*`, requestStage: 'Request' }] })
    try {
      await typeChars(' +못물음')
      await key('Enter')
      for (let i = 0; i < 100 && pausedCount() === 0; i += 1) await sleep(50)
      await sleep(300)
      await fulfillPaused(500, { error: 'boom' })
    } finally {
      await releasePaused().catch(() => undefined)
      await send('Fetch.disable').catch(() => undefined)
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
    }
    await sleep(1000)
    check('★ 묻기에 실패해도 기억해 둔 Enter 는 만들지 않는다', (await children()).length === count, `${(await children()).length}/${count}`)
    await key('Escape')

    const bad = await api('GET', '/mention-candidates?q=&kinds=user')
    check('`kinds` 의 다른 값은 400', bad.status === 400, String(bad.status))

    // 만들기에 실패하면 친 글이 남고 까닭을 말한다
    const failed = `못 만든 문서 ${stamp}`
    await caretAtEnd(ids.esc)
    await typeChars(` [[${failed}`)
    await answered()
    await send('Network.setBypassServiceWorker', { bypass: true })
    await send('Fetch.enable', { patterns: [{ urlPattern: `*/api/workspaces/${workspaceId}/pages`, requestStage: 'Request' }] })
    try {
      await key('Enter')
      for (let i = 0; i < 100 && pausedCount() === 0; i += 1) await sleep(50)
      check('전제: 만들기 요청을 붙잡았다', pausedCount() === 1, String(pausedCount()))
      check('★ 만드는 동안 친 글은 그대로', (await textIn(ids.esc)).endsWith(`[[${failed}`), await textIn(ids.esc))
      await fulfillPaused(500, { error: 'boom' })
    } finally {
      await releasePaused().catch(() => undefined)
      await send('Fetch.disable').catch(() => undefined)
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
    }
    check('★ 만들기에 실패하면 말하고 친 글이 남는다',
      (await waitFor(`document.body.textContent.includes('하위 페이지를 만들지 못했습니다')`, 5000)) && (await textIn(ids.esc)).endsWith(`[[${failed}`) && (await children()).length === count,
      await textIn(ids.esc))

    // 동기화 블록 안 — 하위 페이지가 설 수 없는 자리에는 새 페이지 줄이 없다. 링크는 넣을 수 있다
    const synced = await makePage(`위키 동기화 ${stamp}`)
    const inner = randomUUID()
    await saveBody(synced, { blocks: [{ ...block(randomUUID(), ''), type: 'synced_block', title: [], children: [block(inner, 'inner 줄 ')] }] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${synced}` })
    await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
    await waitHydrated('[data-testid="suggestion-mode-toggle"]', 20000)
    await caretAtEnd(inner)
    await typeChars(`[[${first}`)
    await answered()
    check('★ 동기화 블록 안에는 새 페이지 줄이 없다', (await selectedIs(first)) && !(await evaluate(`!!document.querySelector('${NEW}')`)), await rows())
    await key('Enter')
    check('동기화 블록 안에도 링크는 넣는다', await waitFor(`document.querySelector('${CONTENT(inner)} .blk-mention-page')?.textContent === ${JSON.stringify(first)}`, 5000), await textIn(inner))

    // 데이터베이스의 행 페이지 — 그 행의 하위 페이지가 된다
    const db = (await api('POST', `/pages/${synced}/databases`, { name: `위키 표 ${stamp}` })).body.database
    const row = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [] })).body.row.id
    const rowLine = randomUUID()
    await saveBody(row, { blocks: [block(rowLine, 'row 줄 ')] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${row}` })
    await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
    await waitHydrated('[data-testid="suggestion-mode-toggle"]', 20000)
    const inRow = `행 안의 문서 ${stamp}`
    await caretAtEnd(rowLine)
    await typeChars(`+${inRow.replaceAll(' ', '')}`)
    await answered()
    await key('Enter')
    check('★ 행 페이지에서도 새 페이지를 만들고 그 자리에 링크가 선다',
      await waitFor(`document.querySelector('${CONTENT(rowLine)} .blk-mention-page')?.textContent === ${JSON.stringify(inRow.replaceAll(' ', ''))}`, 10000), await textIn(rowLine))
    check('그 행의 하위 페이지다', (await api('GET', `/pages?parent=${row}`)).body.pages.some((p) => p.title === inRow.replaceAll(' ', '')))

    // ⑨ 제안 모드 — 새 페이지 줄이 없다
    await open()
    let suggesting = false
    for (let i = 0; i < 4 && !suggesting; i += 1) {
      await clickSelector('[data-testid="suggestion-mode-toggle"]')
      suggesting = await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 2000)
    }
    check('전제: 제안 모드', suggesting && (await waitFor(`document.querySelector('.blk-editor')?.dataset.suggesting === 'true'`, 3000)))
    await caretAtEnd(ids.suggest)
    await typeChars('[[제안 중의 제목')
    await answered()
    check('★ 제안 모드에는 새 페이지 줄이 없다 — "일치하는 페이지가 없습니다"',
      !(await evaluate(`!!document.querySelector('${NEW}')`)) && (await evaluate(`document.querySelector('${LIST}')?.textContent`)) === '일치하는 페이지가 없습니다', await rows())
    await key('Escape')
    await clickSelector('[data-testid="suggestion-mode-pill"] button[aria-label="제안 모드 끄기"]')
    await waitFor(`!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 3000)

    // ⑩ 375px — 긴 줄의 끝에서 연 메뉴가 화면 안
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 900, deviceScaleFactor: 1, mobile: false })
    try {
      await open()
      const inside = (selector) => evaluate(`(() => { const r = document.querySelector('${selector}')?.getBoundingClientRect(); return r ? JSON.stringify([Math.round(r.left), Math.round(r.right), document.documentElement.clientWidth]) : '(없음)' })()`)
      const fits = (got) => got !== '(없음)' && (([l, r, w]) => l >= 0 && r <= w)(JSON.parse(got))
      /** 캐럿이 줄의 오른쪽 반에 있어야 검사가 된다. */
      const caretRight = () => evaluate(`getSelection().getRangeAt(0).getBoundingClientRect().left > document.documentElement.clientWidth / 2`)
      await caretAtEnd(ids.long)
      for (let i = 0; i < 30 && !(await caretRight()); i += 1) await typeText('가')
      check('전제: 캐럿이 오른쪽 반에 있다', await caretRight())
      for (const [typed, selector, name] of [[' /', '[role="listbox"][aria-label="블록 삽입"]', 'slash'], [' @', AT, 'at'], [' [[', LIST, 'wiki']]) {
        await typeChars(typed)
        await waitFor(`!!document.querySelector('${selector}')`, 5000)
        await sleep(500)
        const got = await inside(selector)
        check(`★ 375px · 긴 줄의 끝 — \`${typed.trim()}\` 메뉴가 화면 안`, fits(got), got)
        await snap(`wl1-375-${name}.png`)
        if (name === 'wiki') {
          await setDark(true)
          await snap('wl1-375-wiki-dark.png')
          await setDark(false)
        }
        await key('Escape')
      }
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
