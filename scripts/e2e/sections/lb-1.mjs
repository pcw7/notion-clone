import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, caretAtEnd, check, click, clickSelector, createUser, evaluate, joinAs, key, makePage, readBody, saveBody,
    sectionIf, sectionThrew, send, session, setDark, snap, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('페이지 링크 블록 (LB-1 · F-02-13)')) { try {
    // 정본 §3.4 [보강 LB-1]. `/페이지 링크` → 고르기 → 줄 → 눌러 열기 → 이름 따라오기 → 백링크 → 바꾸기 → Esc → 새로고침 → 블록 고르기 →
    // 권한 없는 사람 → 공개 페이지. 스스로 데이터를 만든다.
    const stamp = Date.now() % 1000000
    const targetName = `링크 대상 ${stamp}`
    const otherName = `링크 둘째 ${stamp}`
    const renamed = `링크 새 이름 ${stamp}`
    const sourceName = `링크를 두는 곳 ${stamp}`
    const target = await makePage(targetName)
    const other = await makePage(otherName)
    const source = await makePage(sourceName)
    const ids = { sub: randomUUID(), line: randomUUID(), esc: randomUUID() }
    const block = (id, text) => ({ id, type: 'paragraph', title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    await saveBody(source, { blocks: [block(ids.sub, '위의 글'), block(ids.line, '')] })

    const PICKER = '[data-testid="link-page-picker"]'
    const INPUT = '[data-testid="link-page-picker-input"]'
    const option = (id) => `[data-testid="link-page-picker-option"][data-page-id="${id}"]`
    const LINE = '.blk-editor .blk-link-to-page'
    const lines = () => evaluate(`JSON.stringify([...document.querySelectorAll('${LINE}')].map((l) => l.textContent.replace('↗', '').trim()))`)
    const blockCount = () => evaluate(`document.querySelectorAll('.blk-editor [data-block-id]').length`)
    const editorReady = async () => {
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
      await waitHydrated('[data-testid="suggestion-mode-toggle"]', 20000)
    }
    const open = async (page) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await editorReady()
    }
    const typeChars = async (text) => {
      for (const ch of text) await typeText(ch)
    }
    /** `/페이지 링크` 를 치고 Enter — 고르개가 선다. */
    const openPicker = async (blockId) => {
      await caretAtEnd(blockId)
      // 메뉴는 공백에서 닫힌다 — 붙여 친다
      await typeChars('/페이지링크')
      await waitFor(`!!document.querySelector('[role="listbox"][aria-label="블록 커맨드"] [role="option"], [role="listbox"] [role="option"]')`, 5000)
      await key('Enter')
      return waitFor(`!!document.querySelector('${PICKER}')`, 8000)
    }
    const pick = async (title, id) => {
      await typeChars(title)
      const found = await waitFor(`!!document.querySelector('${option(id)}') && document.querySelector('${PICKER} [role="listbox"]').getAttribute('aria-busy') !== 'true'`, 10000)
      if (found) await clickSelector(option(id))
      return found
    }
    const center = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 } })()`)

    await open(source)

    // ① 넣기
    check('★ `/페이지 링크` Enter — 페이지 고르개가 선다 · 아직 블록은 없다', (await openPicker(ids.line)) && (await lines()) === '[]', await lines())
    check('★ 골라 누르면 그 페이지의 줄이 서고 고르개가 닫힌다',
      (await pick(targetName, target)) && (await waitFor(`!document.querySelector('${PICKER}') && (document.querySelector('${LINE}')?.textContent ?? '').includes(${JSON.stringify(targetName)})`, 8000)), await lines())
    await typeText('아래')
    check('★ 캐럿은 링크 줄 다음 줄에 선다',
      await waitFor(`document.querySelector('${LINE}')?.closest('[data-block-id]')?.nextElementSibling?.textContent === '아래'`, 5000),
      await evaluate(`document.querySelector('.blk-editor').textContent`))
    let stored = []
    for (let i = 0; i < 40; i += 1) {
      stored = (await readBody(source)).doc.blocks
      if (stored.some((b) => b.type === 'link_to_page')) break
      await sleep(150)
    }
    const linkBlock = stored.find((b) => b.type === 'link_to_page')
    check('★ 저장된 블록은 link_to_page 이고 대상 id 만 든다(빈 문단 자리 · 같은 id)',
      linkBlock?.id === ids.line && linkBlock?.properties?.page_id === target && !JSON.stringify(linkBlock).includes(targetName), JSON.stringify(linkBlock))

    // ② 눌러 열기 → 뒤로 → 이름 따라오기
    await clickSelector(`${LINE} .blk-page-link`)
    check('★ 누르면 그 페이지가 열린다', await waitFor(`location.pathname === '/w/${workspaceId}/${target}'`, 10000), await evaluate('location.pathname'))
    await editorReady()
    check('★ 대상의 백링크에 이 페이지가 있다',
      await waitFor(`(document.querySelector('[data-testid="page-backlinks"]')?.textContent ?? '').includes(${JSON.stringify(sourceName)})`, 10000),
      await evaluate(`document.querySelector('[data-testid="page-backlinks"]')?.textContent ?? '(없음)'`))
    await api('PATCH', `/pages/${target}`, { title: renamed })
    await open(source)
    check('★ 대상 이름을 바꾸면 줄의 제목도 바뀐다', await waitFor(`(document.querySelector('${LINE}')?.textContent ?? '').includes(${JSON.stringify(renamed)})`, 10000), await lines())

    // ③ 블록 메뉴 "페이지 바꾸기"
    const BLOCK_MENU = '[role="menu"][aria-label="블록 메뉴"]'
    const menuOf = async (label) => {
      const at = await center(LINE)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x + 3, y: at.y + 1 })
      await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 5000)
      await clickSelector('.blk-gutter-grip')
      const found = await waitFor(`[...document.querySelectorAll('${BLOCK_MENU} [role="menuitem"]')].some((e) => e.textContent.trim().startsWith(${JSON.stringify(label)}))`, 6000)
      if (found) await evaluate(`[...document.querySelectorAll('${BLOCK_MENU} [role="menuitem"]')].find((e) => e.textContent.trim().startsWith(${JSON.stringify(label)}))?.click()`)
      return found
    }
    check('★ 블록 메뉴에 "페이지 바꾸기" — 누르면 고르개', (await menuOf('페이지 바꾸기')) && (await waitFor(`!!document.querySelector('${PICKER}')`, 8000)))
    await waitFor(`document.activeElement === document.querySelector('${INPUT}')`, 5000)
    check('★ 다른 페이지를 고르면 같은 줄의 대상만 바뀐다',
      (await pick(otherName, other)) && (await waitFor(`(document.querySelector('${LINE}')?.textContent ?? '').includes(${JSON.stringify(otherName)}) && document.querySelectorAll('${LINE}').length === 1`, 8000)), await lines())

    // ④ 고르지 않고 닫기 — 아래에서 본문을 읽어 덧붙이므로 바꾼 대상이 서버에 실린 뒤에
    let swapped = false
    for (let i = 0; i < 60 && !swapped; i += 1) {
      swapped = (await readBody(source)).doc.blocks.some((b) => b.type === 'link_to_page' && b.properties.page_id === other)
      if (!swapped) await sleep(150)
    }
    check('★ 바꾼 대상이 저장된다', swapped)
    await saveBody(source, { blocks: [...(await readBody(source)).doc.blocks, block(ids.esc, '')] })
    await open(source)
    const before = await blockCount()
    check('전제: 빈 줄에서 고르개가 선다', await openPicker(ids.esc))
    await waitFor(`document.activeElement === document.querySelector('${INPUT}')`, 5000)
    await key('Escape')
    await waitFor(`!document.querySelector('${PICKER}')`, 5000)
    check('★ Esc — 빈 링크 블록이 남지 않는다', (await blockCount()) === before && (await evaluate(`document.querySelectorAll('${LINE}').length`)) === 1, `${before} → ${await blockCount()}`)
    check('전제: 바깥을 눌러 닫을 고르개', await openPicker(ids.esc))
    const above = await center(`.blk-editor [data-block-id="${ids.sub}"]`)
    await click(above.x, above.y)
    check('★ 바깥을 눌러 닫아도 빈 블록이 남지 않는다',
      (await waitFor(`!document.querySelector('${PICKER}')`, 5000)) && (await blockCount()) === before, `${before} → ${await blockCount()}`)

    // ⑤ 새로고침 · 블록 고르기(NS-1 — Alt+Shift+클릭) · 복제
    // 하위 페이지 줄(사진에서 링크 줄과 견준다 · 아래 공개 페이지에서 게시되는 대상)
    const childName = `공개 하위 ${stamp}`
    const child = (await api('POST', '/pages', { title: childName, parentPageId: source })).body.page.id
    await open(source)
    check('★ 새로고침해도 남는다', await waitFor(`(document.querySelector('${LINE}')?.textContent ?? '').includes(${JSON.stringify(otherName)})`, 10000), await lines())
    const press = async (at, modifiers) => {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, button: 'none', buttons: 0, modifiers })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: 1, modifiers })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1, modifiers })
    }
    const selected = () => evaluate(`JSON.stringify([...document.querySelectorAll('.blk-editor .blk-selected')].map((e) => e.closest('[data-block-id]')?.dataset.blockId ?? e.dataset.blockId))`)
    await press(await center(`.blk-editor [data-block-id="${ids.sub}"]`), 9)
    // 줄의 오른쪽 빈 자리 — 링크 글자 위를 누르면 새 탭이 된다
    const blank = await evaluate(`(() => { const r = document.querySelector('${LINE}').getBoundingClientRect(); return { x: r.right - 8, y: r.y + r.height / 2 } })()`)
    await press(blank, 9)
    check('★ Alt+Shift+클릭 — 글 줄과 링크 블록을 같이 고른다', JSON.parse(await selected()).length >= 2 && (await selected()).includes(ids.line), await selected())
    await key('Escape')
    check('★ 블록 메뉴 "복제" — 같은 대상의 링크 블록이 하나 더', (await menuOf('복제')) && (await waitFor(`document.querySelectorAll('${LINE}').length === 2`, 8000)), await lines())

    await snap('lb1-light.png')
    await setDark(true)
    await snap('lb1-dark.png')
    await setDark(false)
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
    try {
      await open(source)
      check('★ 375px — 줄이 화면 안에 선다', await waitFor(`(() => { const e = document.querySelector('${LINE}'); return !!e && e.getBoundingClientRect().right <= 375 })()`, 10000))
      await snap('lb1-375.png')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }

    // ⑥ 볼 수 없는 사람
    // 상속을 끊고(사본 권한) 워크스페이스 전원의 것을 거둔다 — 만든 사람의 것은 남긴다
    const access = (body) => api('POST', `/pages/${other}/access`, body)
    await access({ action: 'restrict' })
    await access({ action: 'grant', principal: { type: 'user', id: e2e.ctx.userId }, level: 'full_access' })
    await access({ action: 'revoke', principal: { type: 'workspace_everyone' } })
    const mate = await joinAs(workspaceId, await createUser(`링크 대상을 못 보는 멤버 ${stamp}`), 'member')
    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${source}` })
      const shown = await waitFor(`(document.querySelector('${LINE}')?.textContent ?? '').includes('볼 수 없는 페이지')`, 20000)
      await sleep(800)
      check('★ 권한 없는 사람 — "볼 수 없는 페이지" · 누를 수 없다 · 이름이 화면 어디에도 없다',
        shown && (await evaluate(`!document.querySelector('${LINE} a[href]') && !document.documentElement.outerHTML.includes(${JSON.stringify(otherName)})`)), await lines())
    } finally {
      await browseAs(session)
    }

    // ⑦ 공개 페이지 — 게시된 대상(하위 페이지)만 링크 · 그 밖은 이름 없이
    const now = (await readBody(source)).doc.blocks
    await saveBody(source, { blocks: [...now, { id: randomUUID(), type: 'link_to_page', title: [], properties: { page_id: child }, format: {}, children: [] }] })
    const token = (await api('PUT', `/pages/${source}/publish`)).body?.token
    try {
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      const opened = await waitFor(`(document.querySelector('[data-testid="public-page-link"]')?.textContent ?? '').includes(${JSON.stringify(childName)})`, 20000)
      check('★ 공개 — 게시된 대상은 이름 + 링크', opened, await evaluate(`document.querySelector('[data-testid="public-body"]')?.textContent ?? '(없음)'`))
      check('★ 공개 — 게시되지 않은 대상은 "비공개 페이지" · 이름이 어디에도 없다',
        await evaluate(`(document.querySelector('[data-testid="public-body"]')?.textContent ?? '').includes('비공개 페이지') && !document.documentElement.outerHTML.includes(${JSON.stringify(otherName)})`))
    } finally {
      await api('DELETE', `/pages/${source}/publish`)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
