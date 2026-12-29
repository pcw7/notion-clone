import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    afterFocusTimer, api, BASE, check, click, clickSelector, evaluate, key, line, makePage, MOD, readBody, saveBody, sectionIf, sectionThrew, send, setDark, snap,
    textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('슬래시의 동작 (SA-1 · F-01-04)')) { try {
    // 정본 [보강 SA-1]. `/` 에서 복제 → 되돌리기 → 삭제 → 되돌리기 → 링크 → 코멘트 → 옮기기 → 날짜 · 리마인더 → `/turnh1` → 제안 모드 →
    // 다크 · 375px. 스스로 데이터를 만든다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const pageId = await makePage(`슬래시의 동작 SA-1 ${Date.now()}`)
    const ids = Object.fromEntries(['copy', 'remove', 'read', 'date', 'remind', 'turn', 'last'].map((name) => [name, randomUUID()]))
    const block = (id, text) => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })
    await saveBody(pageId, {
      blocks: [
        block(ids.copy, '복제할 줄'), block(ids.remove, '지울 줄'), block(ids.read, '읽을 줄'), block(ids.date, '날짜 줄'), block(ids.remind, '알림 줄'),
        block(ids.turn, '바꿀 줄'), block(ids.last, '끝'),
      ],
    })

    const LIST = '[role="listbox"][aria-label="블록 삽입"]'
    const COMPOSER = '[role="dialog"][aria-label="블록에 코멘트"]'
    const DIALOG = '[data-testid="move-blocks-dialog"]'
    const CONTENT = (id) => `.blk-editor [data-block-id="${id}"] > *:first-child`
    const textOf = (id) => evaluate(`document.querySelector('${CONTENT(id)}')?.textContent ?? '(없음)'`)
    const bodyText = () => evaluate(`document.querySelector('.blk-editor').textContent`)
    const blocks = () => evaluate(`document.querySelectorAll('.blk-editor [data-block-id]').length`)
    const labels = () => evaluate(`JSON.stringify([...document.querySelectorAll('${LIST} [role="option"]')].map((o) => o.firstChild.textContent))`)
    const caretAtEnd = async (id, text = null) => {
      // 자식이 있는 블록은 가운데가 자식이다 — 그 블록의 글(`text`)이 그려진 자리를 누른다
      const box = text === null ? await line(id) : await evaluate(`(() => {
        const walk = document.createTreeWalker(document.querySelector('.blk-editor [data-block-id="${id}"]'), NodeFilter.SHOW_TEXT)
        while (walk.nextNode()) if (walk.currentNode.data.includes(${JSON.stringify(text)})) { const range = document.createRange(); range.selectNodeContents(walk.currentNode)
          const b = range.getBoundingClientRect(); return { x: b.x, y: b.y, h: b.height } }
        return null })()`)
      await click(box.x + 4, box.y + box.h / 2)
      await afterFocusTimer()
      await key('End')
      await sleep(80)
    }
    /** 메뉴는 `/` 가 마지막으로 들어간 글자일 때 열린다 — `/` 를 먼저 넣고 쿼리를 잇는다. */
    const typeSlash = async (query) => {
      await typeText(' /')
      await waitFor(`!!document.querySelector('${LIST}')`, 5000)
      if (query !== '') await typeText(query)
    }
    /** 그 블록의 끝에 ` /쿼리` 를 치고 골라진 줄이 `label` 이 될 때까지 기다린 뒤 Enter. */
    const slash = async (id, query, label, text = null) => {
      await caretAtEnd(id, text)
      await typeSlash(query)
      const ready = await waitFor(`document.querySelector('${LIST} [role="option"][aria-selected="true"]')?.firstChild.textContent === '${label}'`, 8000)
      check(`전제: /${query} 의 첫 후보는 ${label}`, ready, await labels())
      if (ready) await key('Enter')
      return ready
    }
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
      await waitHydrated('[data-testid="comment-panel-toggle"]', 15000)
    }

    await open()
    const total = await blocks()

    // ① 복제 — `/복제` 는 어느 쪽에도 남지 않는다 · 한 번의 되돌리기.
    await slash(ids.copy, '복제', '복제')
    check('★ 블록이 하나 는다', await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length === ${total + 1}`, 5000), String(await blocks()))
    check('★ 어느 쪽에도 `/복제` 가 없다', !(await bodyText()).includes('/') && (await bodyText()).split('복제할 줄').length === 3, await bodyText())
    await key('z', MOD)
    check('★ Ctrl+Z 한 번에 복제본이 사라진다', await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length === ${total}`, 5000), await bodyText())

    // ② 삭제 · 되돌리기.
    await open()
    await slash(ids.remove, '삭제', '삭제')
    check('★ 그 블록이 지워진다', await waitFor(`!document.querySelector('${CONTENT(ids.remove)}')`, 5000), await bodyText())
    check('다른 블록은 그대로', (await blocks()) === total - 1)
    await key('z', MOD)
    check('★ Ctrl+Z 한 번에 돌아온다', await waitFor(`(document.querySelector('${CONTENT(ids.remove)}')?.textContent ?? '').startsWith('지울 줄')`, 5000), await bodyText())

    // ③ 링크 복사 — 캐럿은 그대로.
    await open()
    await evaluate(`(() => { window.__sa1 = null; navigator.clipboard.writeText = async (t) => { window.__sa1 = t } })()`)
    await slash(ids.read, 'copylink', '블록 링크 복사')
    check('★ 그 블록의 링크가 복사된다', await waitFor(`(window.__sa1 ?? '').includes('${pageId}') && window.__sa1.includes('${ids.read}')`, 5000), await evaluate(`String(window.__sa1)`))
    await typeText('뒤')
    check('★ `/copylink` 는 지워지고 캐럿은 그 자리', await waitFor(`document.querySelector('${CONTENT(ids.read)}')?.textContent === '읽을 줄 뒤'`, 5000), await textOf(ids.read))

    // ④ 코멘트 — 그 블록의 창.
    await slash(ids.read, '댓글', '코멘트')
    check('★ 그 블록의 코멘트 창이 열린다', await waitFor(`(document.querySelector('${COMPOSER}')?.textContent ?? '').includes('읽을 줄')`, 8000), await evaluate(`document.querySelector('${COMPOSER}')?.textContent ?? '(없음)'`))
    check('★ `/댓글` 이 남지 않는다', !(await textOf(ids.read)).includes('/'), await textOf(ids.read))

    // ⑤ 옮기기 — 고르는 창.
    await open()
    await slash(ids.read, 'moveto', '다른 페이지로 옮기기')
    check('★ 옮기기 창이 열린다', await waitFor(`!!document.querySelector('${DIALOG}')`, 8000))
    check('★ `/moveto` 가 남지 않는다', !(await textOf(ids.read)).includes('/'), await textOf(ids.read))
    await waitFor(`document.querySelector('${DIALOG}')?.contains(document.activeElement)`, 3000)
    await key('Escape')
    await waitFor(`!document.querySelector('${DIALOG}')`, 3000)

    // ⑥ 날짜 · 리마인더 칩 — 캐럿은 칩 뒤.
    const chip = (id) => `document.querySelector('${CONTENT(id)} .blk-mention-date')`
    await open()
    await slash(ids.date, '날짜', '날짜')
    check('★ 오늘의 날짜 칩', await waitFor(`!!${chip(ids.date)} && !${chip(ids.date)}.dataset.reminder`, 5000), await textOf(ids.date))
    await typeText('뒤')
    check('★ 캐럿은 칩 뒤', await waitFor(`/ 뒤$/.test(document.querySelector('${CONTENT(ids.date)}')?.textContent ?? '')`, 5000), await textOf(ids.date))
    await slash(ids.remind, '리마인더', '리마인더')
    check('★ 리마인더 칩(종)', await waitFor(`${chip(ids.remind)}?.dataset.reminder === 'true'`, 5000), await textOf(ids.remind))
    check('`/` 가 남지 않는다', !(await textOf(ids.remind)).includes('/'), await textOf(ids.remind))

    // ⑦ /turnh1 — 바꾸기 명령만.
    await caretAtEnd(ids.turn)
    await typeSlash('turn')
    check('★ /turn 은 바꾸기 명령만', await waitFor(`(() => { const t = [...document.querySelectorAll('${LIST} [role="option"]')].map((o) => o.firstChild.textContent); return t.includes('제목 1') && t.includes('할 일 목록') && !t.includes('구분선') && !t.includes('삭제') })()`, 8000), await labels())
    await typeText('h1')
    check('전제: 첫 후보는 제목 1', await waitFor(`document.querySelector('${LIST} [role="option"][aria-selected="true"]')?.firstChild.textContent === '제목 1'`, 5000), await labels())
    await key('Enter')
    check('★ 제목 1 로 바뀐다 · 글은 그대로', await waitFor(`(() => { const e = document.querySelector('${CONTENT(ids.turn)}'); return !!e && (e.matches('h1, .blk-heading_1') || !!e.querySelector('h1')) && e.textContent.trim() === '바꿀 줄' })()`, 5000), await evaluate(`document.querySelector('${CONTENT(ids.turn)}')?.outerHTML.slice(0, 200)`))

    // ⑧ 동작 묶음은 맨 끝 — 사진(밝음 · 어두움 · 375px).
    const openMenu = async () => {
      await caretAtEnd(ids.last)
      await typeSlash('')
      await waitFor(`(document.querySelector('${LIST}')?.textContent ?? '').includes('리마인더')`, 8000)
      await evaluate(`(() => { const l = document.querySelector('${LIST}'); l.scrollTop = l.scrollHeight })()`)
      await sleep(150)
    }
    await open()
    await openMenu()
    const tail = await evaluate(`JSON.stringify([...document.querySelectorAll('${LIST} [role="option"]')].slice(-7).map((o) => o.textContent))`)
    check('★ 쿼리 없이도 동작 묶음이 끝에 선다', tail === JSON.stringify(['복제', '삭제', '다른 페이지로 옮기기', '블록 링크 복사', '코멘트', '날짜', '리마인더'].map((l) => `${l}동작`)), tail)
    await snap('sa1-light.png')
    await setDark(true)
    await snap('sa1-dark.png')
    await setDark(false)
    await key('Escape')
    // 메뉴는 캐럿의 왼쪽에 선다(이 조각 앞부터) — 짧은 줄에서 본다. 메뉴 전체가 사진에 들게 창을 높인다
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 1100, deviceScaleFactor: 1, mobile: false })
    await open()
    await openMenu()
    const inside = await evaluate(`(() => { const r = document.querySelector('${LIST}').getBoundingClientRect(); return JSON.stringify([r.left >= 0, r.right <= document.documentElement.clientWidth]) })()`)
    check('375px — 메뉴가 화면 안', inside === '[true,true]', inside)
    await snap('sa1-375.png')
    await setDark(true)
    await snap('sa1-375-dark.png')
    await setDark(false)
    await key('Escape')
    await send('Emulation.clearDeviceMetricsOverride')

    // ⑨ 제안 모드 — 삭제 · 옮기기 · 복제가 빠진다.
    await open()
    let suggesting = false
    for (let i = 0; i < 4 && !suggesting; i += 1) {
      await clickSelector('[data-testid="suggestion-mode-toggle"]')
      suggesting = await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 2000)
    }
    check('전제: 제안 모드', suggesting && (await waitFor(`document.querySelector('.blk-editor')?.dataset.suggesting === 'true'`, 3000)))
    await key('Escape')
    await openMenu()
    const offered = await labels()
    check('★ 제안 모드의 목록에는 삭제 · 옮기기 · 복제가 없고 링크 · 코멘트는 있다',
      await waitFor(`(() => { const t = [...document.querySelectorAll('${LIST} [role="option"]')].map((o) => o.firstChild.textContent)
        return t.includes('블록 링크 복사') && t.includes('코멘트') && !['삭제', '다른 페이지로 옮기기', '복제'].some((l) => t.includes(l)) })()`, 5000), offered)
    await key('Escape')
    await clickSelector('[data-testid="suggestion-mode-pill"] button[aria-label="제안 모드 끄기"]')
    await waitFor(`!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 3000)

    // 정말 옮긴다 · 사본이 있는 동기화 원본이 든 블록을 지울 때는 먼저 묻는다
    const target = await makePage(`옮겨 갈 곳 SA-1 ${Date.now()}`)
    const far = { move: randomUUID(), box: randomUUID(), origin: randomUUID(), inner: randomUUID(), end: randomUUID(), copy: randomUUID() }
    const nested = (id, type, text, children, properties = {}) => ({ id, type, title: text === '' ? [] : [textRun(text)], properties, format: {}, children })
    const source = await makePage(`옮기고 지우는 곳 SA-1 ${Date.now()}`)
    await saveBody(source, { blocks: [
      block(far.move, '옮길 줄'), nested(far.box, 'toggle', '원본이 든 토글', [nested(far.origin, 'synced_block', '', [block(far.inner, '원본 글')])]), block(far.end, '끝'),
    ] })
    await saveBody(target, { blocks: [block(randomUUID(), '받는 곳'), nested(far.copy, 'synced_block', '', [], { synced_from: far.origin })] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${source}` })
    await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
    await waitHydrated('[data-testid="comment-panel-toggle"]', 15000)
    if (await slash(far.move, 'moveto', '다른 페이지로 옮기기')) {
      await waitFor(`!!document.querySelector('${DIALOG}')`, 8000)
      const choice = `${DIALOG} [data-page-id="${target}"]`
      await waitFor(`!!document.querySelector('${choice}')`, 8000)
      await clickSelector(choice)
      const gone = await waitFor(`!document.querySelector('${CONTENT(far.move)}')`, 10000)
      let there = ''
      for (let i = 0; i < 40 && !there.includes('옮길 줄'); i += 1) {
        there = (await readBody(target)).doc.blocks.map((b) => b.title.map((r) => r.plain_text).join('')).join('|')
        await sleep(150)
      }
      check('★ 고른 페이지로 정말 옮겨 간다 — `/moveto` 는 따라가지 않는다', gone && there.includes('옮길 줄') && !there.includes('/'), there)
    }
    await evaluate(`(() => { window.__asked = []; window.confirm = (m) => { window.__asked.push(m); return window.__answer === true }; return true })()`)
    if (await slash(far.box, 'delete', '삭제', '원본이 든 토글')) {
      const asked = await waitFor(`window.__asked.length === 1 && window.__asked[0].includes('사본 1개')`, 8000)
      await sleep(300)
      check('★ 사본이 있는 원본이 들어 있으면 묻고, 아니라고 하면 지우지 않는다', asked && (await evaluate(`!!document.querySelector('${CONTENT(far.box)}')`)), await evaluate('JSON.stringify(window.__asked)'))
    }
    await evaluate('(() => { window.__answer = true; return true })()')
    if (await slash(far.box, 'delete', '삭제', '원본이 든 토글')) check('★ 그렇다고 하면 지운다', await waitFor(`!document.querySelector('[data-block-id="${far.box}"]')`, 8000), await bodyText())

    // 템플릿 편집 화면에서도 된다
    const db = (await api('POST', '/databases', { name: `틀의 표 SA-1 ${Date.now()}`, privateTop: true })).body.database
    const template = (await api('POST', `/data-sources/${db.dataSourceId}/templates`, { title: '틀' })).body.template.id
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}/templates/${template}` })
    await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
    await waitHydrated('.blk-editor')
    await sleep(500)
    await clickSelector('.blk-editor [data-block-id]')
    await typeText('틀의 줄')
    await typeSlash('')
    await typeText('duplicate')
    await waitFor(`document.querySelector('${LIST} [role="option"][aria-selected="true"]')?.firstChild.textContent === '복제'`, 5000)
    await key('Enter')
    check('★ 템플릿 편집에서도 복제된다', await waitFor(`document.querySelector('.blk-editor').textContent.split('틀의 줄').length === 3`, 5000), await bodyText())
  } catch (thrown) { await sectionThrew(thrown) } }
}
