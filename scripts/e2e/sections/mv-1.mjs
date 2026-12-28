import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, check, click, clickSelector, createUser, ctx, evaluate, joinAs, key, MOD, openTab, readBody, restartCollab,
    saveBody, sectionIf, sectionThrew, send, SHIFT, snap, stopCollab, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('블록을 다른 페이지로 옮기기 (MV-1 · F-01-08)')) { try {
    // 블록 메뉴 → 고르개 → 서버가 두 본문을 바꾼다 → 알림(열기 · 되돌리기). 하나 · 여러 개(중첩) · 코멘트 단 글 · 버튼 · 둘째 탭 · 키보드만 ·
    // 권한 없는 페이지 · 꺼진 항목 · 옛 블록 링크. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만. 자기 데이터를 만든다.
    const stamp = Date.now()
    const para = (text, children = []) => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children })
    const targetName = `회의록 MV-1 ${stamp}`
    const source = (await api('POST', '/pages', { title: `옮기기 원본 ${stamp}` })).body.page.id
    const target = (await api('POST', '/pages', { title: targetName })).body.page.id
    const one = para('하나만 옮길 줄')
    const child = para('중첩된 아이')
    const parent = para('부모 줄', [child])
    const sibling = para('이어지는 줄')
    const commented = para('코멘트 단 글')
    const button = { id: randomUUID(), type: 'button', title: [], properties: { label: `옮길 버튼 ${stamp}` }, format: {}, children: [] }
    const holder = { id: randomUUID(), type: 'toggle', title: [textRun('하위 페이지를 든 토글')], properties: {}, format: {}, children: [para('안쪽')] }
    const last = para('남는 줄')
    const landing = para('대상의 원래 줄')
    await saveBody(target, { blocks: [landing] })
    await saveBody(source, { blocks: [one, parent, sibling, commented, button, holder, last] })
    await api('POST', '/pages', { parentPageId: source, at: holder.children[0].id, title: `든 페이지 ${stamp}` })
    const MARK = `옮긴 버튼의 결과 ${stamp}`
    const saved = await api('PUT', `/pages/${source}/buttons/${button.id}`, {
      actions: [{ type: 'insert_blocks', config: { v: 1, position: 'bottom', blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun(MARK)], properties: {}, format: {}, children: [] }] } }],
    })
    const { loadDocState } = await import(new URL('../../../src/lib/collab/doc-store.ts', import.meta.url).href)
    const { textRangeAnchor } = await import(new URL('../../../src/lib/comment/anchor.ts', import.meta.url).href)
    const anchor = textRangeAnchor((await loadDocState(ctx, source)).value.ydoc, commented.id, 0, 3)
    const opened = await api('POST', `/pages/${source}/discussions`, { action: 'open', blockId: commented.id, anchor, richText: [textRun('옮겨도 남는 코멘트')] })
    const mate = await joinAs(workspaceId, await createUser(`옮기기 동료 ${stamp}`), 'member')
    const secret = await api('POST', '/pages', { title: `남의 비밀 MV-1 ${stamp}`, privateTop: true }, { ...authed, cookie: `nc_session=${mate.token}` })
    check('전제 — 버튼의 액션 · 코멘트 · 남의 개인 페이지가 섰다', saved.status === 200 && opened.status < 300 && secret.status < 300 && !!secret.body?.page?.id,
      JSON.stringify([saved.status, opened.status, secret.status]))

    const MENU = '[role="menu"][aria-label="블록 메뉴"]'
    const DIALOG = '[data-testid="move-blocks-dialog"]'
    const NOTICE = '[data-testid="move-blocks-notice"]'
    const OPTIONS = `${DIALOG} [data-testid="move-to-page"]`
    const SEARCH = `${DIALOG} input[aria-label="옮길 페이지 검색"]`
    const row = (id) => `.blk-editor [data-block-id="${id}"]`
    const textsOf = async (id) => (await readBody(id)).doc.blocks.map((b) => (b.title ?? []).map((t) => t.plain_text).join(''))
    const idsOf = async (id) => (await readBody(id)).doc.blocks.map((b) => b.id)
    const open = async (page, first) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('${row(first)}')`, 15000)
      await waitHydrated('[aria-label="페이지 제목"]')
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 10000)
    }
    /** 그 블록의 글에 캐럿을 두고, `extend` 만큼 아래로 더 골라 블록 메뉴를 연다. */
    const openMenu = async (id, extend = 0) => {
      await evaluate(`document.querySelector('${row(id)}')?.scrollIntoView({ block: 'center' })`)
      const at = await evaluate(`(() => { const r = document.querySelector('${row(id)} > .blk, ${row(id)} .blk').getBoundingClientRect(); return { x: r.x + 30, y: r.y + Math.min(r.height / 2, 14) } })()`)
      await click(at.x, at.y)
      await sleep(120)
      if (extend > 0) {
        await key('Escape')
        await sleep(80)
        for (let i = 0; i < extend; i += 1) await key('ArrowDown', SHIFT)
        await sleep(80)
      }
      await key('/', MOD)
      return waitFor(`!!document.querySelector('${MENU}')?.contains(document.activeElement)`, 4000)
    }
    const MOVE_ITEM = `[...document.querySelectorAll('${MENU} > .blk-menu-row > .blk-menu-item')].find((e) => e.textContent.includes('다른 페이지로 옮기기'))`
    const openPicker = async (id, extend = 0) => {
      if (!(await openMenu(id, extend))) return false
      const at = await evaluate(`(() => { const e = ${MOVE_ITEM}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      if (at === null) return false
      await click(at.x, at.y)
      return waitFor(`!!document.querySelector('${SEARCH}')`, 8000)
    }
    const search = async (term) => {
      await clickSelector(SEARCH)
      await evaluate(`document.querySelector('${SEARCH}')?.select()`)
      await typeText(term)
      return waitFor(`[...document.querySelectorAll('${OPTIONS}')].some((e) => e.textContent.includes(${JSON.stringify(term)}))`, 8000)
    }
    const moveTo = async (term) => {
      if (!(await search(term))) return false
      await clickSelector(`${OPTIONS}[data-page-id="${target}"]`)
      return waitFor(`!!document.querySelector('${NOTICE}')`, 10000)
    }
    const closeNotice = () => clickSelector(`${NOTICE} [aria-label="알림 닫기"]`)

    try {
      await open(source, one.id)

      // ① 하나 — 메뉴 · 고르개 · 알림 · 둘째 탭
      const other = await openTab(`${BASE}/w/${workspaceId}/${target}`)
      check('전제 — 둘째 탭이 대상 페이지를 연다', await other.waitFor(`!!document.querySelector('${row(landing.id)}')`, 20000))
      await send('Page.bringToFront')
      check('전제 — 블록 메뉴가 열린다', await openMenu(one.id))
      check('★ 메뉴에 "다른 페이지로 옮기기…"가 선다', await evaluate(`!!(${MOVE_ITEM}) && (${MOVE_ITEM}).getAttribute('aria-disabled') !== 'true'`))
      await snap('mv1-menu.png')
      await key('Escape')
      check('전제 — 고르개가 열린다', await openPicker(one.id))
      check('전제 — 대상이 목록에 있고 지금 페이지는 없다', await search('MV-1') && await evaluate(`(() => { const ids = [...document.querySelectorAll('${OPTIONS}')].map((e) => e.dataset.pageId); return ids.includes('${target}') && !ids.includes('${source}') })()`))
      check('★ 볼 수 없는 페이지(남의 개인 페이지)는 목록에 없다', await evaluate(`![...document.querySelectorAll('${OPTIONS}')].some((e) => e.dataset.pageId === '${secret.body.page.id}')`))
      await snap('mv1-picker.png')
      const noticed = await moveTo(targetName)
      check('★ 옮긴 뒤 알림 — 이름 · 열기 · 되돌리기',
        noticed && await evaluate(`(() => { const n = document.querySelector('${NOTICE}'); return n.textContent.includes(${JSON.stringify(`‘${targetName}’`)}) && !!n.querySelector('[data-testid="move-blocks-open"]') && !!n.querySelector('[data-testid="move-blocks-undo"]') })()`))
      await snap('mv1-notice.png')
      check('★ 원본 화면에서 사라진다', await waitFor(`!document.querySelector('${row(one.id)}')`, 10000))
      check('★ 대상 본문 맨 끝에 같은 id 로 선다', (await idsOf(target)).join() === [landing.id, one.id].join(), JSON.stringify(await textsOf(target)))
      check('★ 둘째 탭(대상)에 곧바로 나타난다', await other.waitFor(`!!document.querySelector('${row(one.id)}')`, 20000))
      await closeNotice()

      // ② 되돌리기
      check('전제 — 다시 옮긴다(이어지는 줄)', await openPicker(sibling.id) && await moveTo(targetName))
      await clickSelector('[data-testid="move-blocks-undo"]')
      check('★ 되돌리기 — 원래 자리(앞 형제 뒤)로 돌아온다',
        await waitFor(`document.querySelector('${NOTICE}')?.textContent.includes('되돌렸습니다')`, 10000)
        && await waitFor(`!!document.querySelector('${row(sibling.id)}')`, 10000)
        && (await idsOf(source)).indexOf(sibling.id) === (await idsOf(source)).indexOf(parent.id) + 1,
        JSON.stringify(await textsOf(source)))
      await closeNotice()

      // ③ 여러 개(중첩 포함) — 부모 줄부터 코멘트 단 글 · 버튼까지
      check('전제 — 넷을 골라 옮긴다', await openPicker(parent.id, 3) && await moveTo(targetName))
      const moved = (await readBody(target)).doc.blocks
      check('★ 문서 순서대로 · 자식까지 함께 간다',
        moved.map((b) => b.id).join() === [landing.id, one.id, parent.id, sibling.id, commented.id, button.id].join()
        && moved.find((b) => b.id === parent.id)?.children?.[0]?.id === child.id, JSON.stringify(moved.map((b) => b.id)))
      await closeNotice()

      // ④ 꺼진 항목 — 하위 페이지가 든 블록
      check('전제 — 하위 페이지를 든 토글의 메뉴', await openMenu(holder.id))
      check('★ 꺼져 있고 까닭을 말한다',
        await evaluate(`(${MOVE_ITEM})?.getAttribute('aria-disabled') === 'true' && (${MOVE_ITEM}).textContent.includes('그 페이지 메뉴에서 옮깁니다')`),
        String(await evaluate(`(${MOVE_ITEM})?.outerHTML ?? '(없음)'`)))
      await key('Escape')

      // ⑤ 옛 블록 링크가 따라간다
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${source}#${child.id}` })
      check('★ 옛 블록 링크 — 지금 든 페이지로 따라간다', await waitFor(`location.pathname.endsWith('/${target}') && location.hash === '#${child.id}'`, 15000), String(await evaluate('location.href')))

      // ⑥ 대상에서 — 코멘트가 따라왔고 버튼을 누를 수 있다
      await open(target, button.id)
      const discussions = (await api('GET', `/pages/${target}/discussions?resolved=false`)).body?.discussions ?? []
      check('★ 코멘트가 대상 페이지에 있다', discussions.length === 1 && discussions[0].comments?.length === 1, JSON.stringify(discussions).slice(0, 300))
      await clickSelector(`${row(button.id)} div.blk-button .blk-button-press`)
      check('★ 옮긴 버튼을 누르면 그대로 일한다',
        await waitFor(`(document.querySelector('${row(button.id)} div.blk-button .blk-button-result')?.textContent ?? '') === '완료' && document.querySelector('.blk-editor').textContent.includes(${JSON.stringify(MARK)})`, 15000),
        String(await evaluate(`document.querySelector('${row(button.id)}')?.textContent ?? '(없음)'`)))

      // ⑦ 키보드만 — 대상에서 "대상의 원래 줄"을 원본으로
      check('전제 — 키보드로 블록 메뉴', await openMenu(landing.id))
      let onItem = false
      for (let i = 0; i < 25 && !onItem; i += 1) {
        onItem = await evaluate(`(document.activeElement?.textContent ?? '').includes('다른 페이지로 옮기기')`)
        if (!onItem) await key('ArrowDown')
      }
      await key('Enter')
      check('전제 — Enter 로 고르개가 열리고 검색 칸에 포커스', onItem && await waitFor(`document.activeElement === document.querySelector('${SEARCH}')`, 8000))
      await typeText(`옮기기 원본 ${stamp}`)
      await waitFor(`!!document.querySelector('${OPTIONS}[data-page-id="${source}"]')`, 8000)
      let onOption = false
      for (let i = 0; i < 10 && !onOption; i += 1) {
        await key('ArrowDown')
        onOption = await evaluate(`document.activeElement?.dataset.pageId === '${source}'`)
      }
      // 단추의 Enter 는 글자(`\r`)가 실려야 눌린다 — `key` 는 keydown 만 보낸다
      const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...enter })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
      check('★ 키보드만으로 옮긴다', onOption && await waitFor(`!!document.querySelector('${NOTICE}')`, 10000) && (await idsOf(source)).includes(landing.id),
        JSON.stringify([onOption, await textsOf(source)]))

      // ⑧ 알림의 "열기" — 옮긴 블록이 있는 곳으로
      await clickSelector('[data-testid="move-blocks-open"]')
      check('★ "열기" — 받은 페이지의 그 블록으로 간다',
        await waitFor(`location.pathname.endsWith('/${source}') && location.hash === '#${landing.id}' && !!document.querySelector('${row(landing.id)}')`, 15000),
        String(await evaluate('location.href')))

      // ⑨ 고르는 사이 대상이 잠겼다 — 창에 까닭이 남고 아무것도 옮겨지지 않는다
      await open(source, last.id)
      const ready = await openPicker(last.id) && await search(targetName)
      await sleep(600) // 친 글자의 목록이 다 온 뒤에 잠근다 — 늦게 오면 잠긴 줄이 빠진 목록이다
      const lock = await api('PUT', `/pages/${target}/lock`)
      await clickSelector(`${OPTIONS}[data-page-id="${target}"]`)
      check('★ 거절되면 창에 까닭이 보인다', ready && lock.status < 300
        && await waitFor(`(document.querySelector('${DIALOG} [data-testid="move-error"]')?.textContent ?? '').includes('잠긴 페이지입니다')`, 10000),
        JSON.stringify([ready, lock.status, await evaluate(`document.querySelector('${DIALOG}')?.textContent ?? '(창 없음)'`)]))
      check('★ 거절되면 두 본문이 그대로다', (await idsOf(source)).includes(last.id) && !(await idsOf(target)).includes(last.id))
      check('★ 거절된 뒤 포커스가 누른 페이지에 남는다', await waitFor(`document.activeElement?.dataset.pageId === '${target}'`, 3000),
        String(await evaluate(`document.activeElement?.outerHTML.slice(0, 160)`)))
      await clickSelector(SEARCH)
      await key('Backspace') // 검색어를 한 글자 줄인다 — 목록을 다시 묻고, 잠긴 줄이 빠진 답이 온다
      await evaluate(`document.querySelector('${OPTIONS}[data-page-id="${target}"]')?.focus()`)
      check('★ 그 줄이 목록에서 빠지면 검색 칸으로 간다',
        await waitFor(`!document.querySelector('${OPTIONS}[data-page-id="${target}"]') && document.activeElement === document.querySelector('${SEARCH}')`, 5000),
        String(await evaluate(`document.activeElement?.outerHTML.slice(0, 160)`)))
      await api('DELETE', `/pages/${target}/lock`)
      await key('Escape')
      check('★ Escape — 창이 닫히고 포커스는 본문으로',
        await waitFor(`!document.querySelector('${DIALOG}') && !!document.activeElement?.closest('.blk-editor')`, 5000),
        String(await evaluate(`document.activeElement?.outerHTML.slice(0, 160)`)))

      // ⑩ 좁은 화면 — 창이 화면 안에 선다. 받는 곳은 데이터베이스의 행 페이지
      const db = (await api('POST', '/databases', { name: `옮겨 받을 표 ${stamp}` })).body.database
      const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const rowTitle = `받는 행 ${stamp}`
      const rowId = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(rowTitle)] } }] })).body.row.id
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      try {
        await open(source, last.id)
        const listed = await openPicker(last.id) && await search(rowTitle)
        check('★ 폭 390 — 고르는 창과 목록이 화면 안에 있다',
          listed && await evaluate(`[document.querySelector('${DIALOG}'), ...document.querySelectorAll('${OPTIONS}')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 100 })`),
          JSON.stringify(await evaluate(`(() => { const r = document.querySelector('${DIALOG}')?.getBoundingClientRect(); return r ? [r.left, r.right, r.top, r.bottom] : null })()`)))
        await snap('mv1-390.png')
        await clickSelector(`${OPTIONS}[data-page-id="${rowId}"]`)
        check('★ 데이터베이스의 행 페이지로도 옮긴다',
          await waitFor(`!!document.querySelector('${NOTICE}')`, 10000) && (await idsOf(rowId)).includes(last.id) && !(await idsOf(source)).includes(last.id),
          JSON.stringify(await idsOf(rowId)))
        check('★ 폭 390 — 알림도 화면 안에 있다', await evaluate(`(() => { const r = document.querySelector('${NOTICE}')?.getBoundingClientRect(); return !!r && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight })()`))
        await snap('mv1-390-notice.png')
      } finally {
        await send('Emulation.clearDeviceMetricsOverride')
      }

      // ⑪ 제안 모드 · 오프라인 — 꺼지고 까닭을 말한다
      const offWith = (why) => evaluate(`(${MOVE_ITEM})?.getAttribute('aria-disabled') === 'true' && (${MOVE_ITEM}).textContent.includes('${why}')`)
      const itemHtml = async () => String(await evaluate(`(${MOVE_ITEM})?.outerHTML ?? '(없음)'`))
      const PILL = '[data-testid="suggestion-mode-pill"]'
      await open(source, landing.id)
      let suggesting = false
      for (let i = 0; i < 4 && !suggesting; i += 1) {
        await clickSelector('[data-testid="suggestion-mode-toggle"]')
        suggesting = await waitFor(`!!document.querySelector('${PILL}')`, 2000)
      }
      const inSuggest = suggesting && await openMenu(landing.id)
      check('★ 제안 모드에서는 꺼져 있고 까닭을 말한다', inSuggest && await offWith('제안 모드에서는 옮길 수 없습니다'), await itemHtml())
      await key('Escape')
      await clickSelector(`${PILL} button[aria-label="제안 모드 끄기"]`)
      await waitFor(`!document.querySelector('${PILL}')`, 3000)
      // 이미 이어진 웹소켓은 네트워크 흉내로 끊기지 않는다 — 협업 서버를 내린다
      await stopCollab()
      try {
        const cut = await waitFor(`document.querySelector('section[aria-label="본문"]')?.dataset.online === 'false'`, 15000)
        const inOffline = cut && await openMenu(landing.id)
        check('★ 오프라인에서는 꺼져 있고 까닭을 말한다', inOffline && await offWith('오프라인에서는 옮길 수 없습니다'), JSON.stringify([cut, inOffline, await itemHtml()]))
      } finally {
        await restartCollab()
      }
      check('이어지면 열린 메뉴에서 다시 켜진다', await waitFor(`(() => { const e = ${MOVE_ITEM}; return !!e && e.getAttribute('aria-disabled') !== 'true' })()`, 40000), await itemHtml())
      await key('Escape')
    } finally {
      for (const id of [source, target]) await api('POST', `/pages/${id}/trash`, {}).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
