import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    afterFocusTimer, api, BASE, check, click, clickSelector, createPage, evaluate, key, line, makePage, MOD, move, saveBody, sectionIf, sectionThrew, send, setDark, SHIFT, snap,
    textRun, typeText, waitFor, waitHydrated, waitStill, workspaceId,
  } = e2e

  if (sectionIf('블록 코멘트 (KM-1 · F-05-07)')) { try {
    // 정본 §3.9 [보강 KM-1]. 메뉴로 구분선에 → 캐럿만 두고 단축키 → 글을 고른 단축키는 글자 코멘트 → 말풍선 · 답글 · 한글 입력 → 새로 읽기 →
    // 여러 블록 → 해결 → 다크 · 375px. 스스로 데이터를 만든다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const pageId = await makePage(`블록 코멘트 KM-1 ${Date.now()}`)
    const [p1, divider, p2] = [randomUUID(), randomUUID(), randomUUID()]
    const block = (id, type, text = '') => ({ id, type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    await saveBody(pageId, { blocks: [block(p1, 'paragraph', '가나다라마바사'), block(divider, 'divider'), block(p2, 'paragraph', '마지막 문단')] })

    const CONTENT = (id) => `.blk-editor [data-block-id="${id}"] > *:first-child`
    const MARK = (id) => `[data-testid="block-comment-mark"][data-block-comment-for="${id}"]`
    const COMPOSER = '[role="dialog"][aria-label="블록에 코멘트"]'
    const TEXT_COMPOSER = '[role="dialog"][aria-label="고른 글자에 코멘트"]'
    const PANEL = '[role="dialog"][aria-label="코멘트"]'
    const MENU = '[role="menu"][aria-label="블록 메뉴"]'
    const textOf = (sel) => evaluate(`document.querySelector('${sel}')?.textContent ?? '(없음)'`)
    const painted = (id) => evaluate(`document.querySelector('${CONTENT(id)}')?.dataset.blockComment === 'true'`)
    const markCount = (id, n) => waitFor(`document.querySelector('${MARK(id)}')?.textContent.trim() === '${n}'`, 8000)
    const gone = (sel) => waitFor(`!document.querySelector('${sel}')`, 8000)
    const there = (sel) => waitFor(`!!document.querySelector('${sel}')`, 8000)
    /** 화면의 그 요소(글이 정확히 같은 것)를 좌표로 누른다. */
    const press = async (selector, text) => {
      const find = `[...document.querySelectorAll('${selector}')].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}))`
      if (!(await waitFor(`!!(${find})`, 5000))) return false
      const at = await evaluate(`(() => { const e = ${find}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await click(at.x, at.y)
      return true
    }
    /** 블록의 왼쪽 끝을 눌러 캐럿을 두고 맨 뒤로. */
    const caretAtEnd = async (id) => {
      const box = await line(id)
      await click(box.x + 4, box.y + box.h / 2)
      await afterFocusTimer()
      await key('End')
      await sleep(80)
    }
    const commentKey = async () => {
      const base = { key: 'M', code: 'KeyM', windowsVirtualKeyCode: 77, nativeVirtualKeyCode: 77, modifiers: MOD | SHIFT }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const write = async (composer, text) => {
      if (!(await there(`${composer} textarea`))) return false
      await waitFor(`document.activeElement === document.querySelector('${composer} textarea')`, 3000)
      await typeText(text)
      return press(`${composer} button`, '남기기')
    }
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
      await waitHydrated('[data-testid="comment-panel-toggle"]', 15000)
    }
    const closePanel = async () => {
      await key('Escape')
      await gone(PANEL)
    }

    await open()

    // ① 구분선에 — 손잡이의 메뉴로.
    const box = await line(divider)
    await move(box.x + box.w / 2, box.y + box.h / 2)
    check('전제: 손잡이가 선다', await there('.blk-gutter-grip'))
    await waitHydrated('.blk-gutter-grip', 5000)
    // 구분선은 줄이 낮아 손잡이의 가운데가 이웃 줄에 걸칠 수 있다 — 손잡이의 x 에 구분선의 가운데 높이를 누른다(가는 동안 다른 줄로 옮겨 가지 않게)
    const grip = await evaluate(`(() => { const r = document.querySelector('.blk-gutter-grip').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y, h: r.height } })()`)
    const at = await line(divider)
    await click(grip.x, Math.min(Math.max(at.y + at.h / 2, grip.y + 2), grip.y + grip.h - 2))
    const hasComment = await press(`${MENU} [role="menuitem"]`, '코멘트')
    check('★ 블록 메뉴에 "코멘트"가 있다', hasComment, await textOf(MENU))
    check('★ 글 없는 블록은 종류 이름을 보인다', (await there(COMPOSER)) && (await textOf(COMPOSER)).includes('구분선'), await textOf(COMPOSER))
    check('코멘트를 남긴다', await write(COMPOSER, '선이 두 개 필요해요'))
    check('★ 구분선이 칠해지고 말풍선 1 이 선다', (await markCount(divider, 1)) && (await painted(divider)))
    check('★ 패널의 머리가 가리키는 블록을 말한다', await waitFor(`document.querySelector('${PANEL} [data-testid="comment-block-head"]')?.textContent === '구분선'`, 8000), await textOf(PANEL))
    await closePanel()

    // ② 글 블록 — 캐럿만 두고 단축키.
    await caretAtEnd(p1)
    await commentKey()
    check('★ 캐럿만 있으면 그 블록의 코멘트 창', (await there(COMPOSER)) && (await textOf(COMPOSER)).includes('“가나다라마바사”'), await textOf(COMPOSER))
    check('남긴다', await write(COMPOSER, '문단 전체 검토'))
    check('★ 글 블록에도 말풍선', (await markCount(p1, 1)) && (await painted(p1)))
    await closePanel()

    // ③ 글을 골랐으면 글자 코멘트.
    const selectedText = () => evaluate(`window.getSelection().toString()`)
    for (let attempt = 0; attempt < 3 && (await selectedText()) !== '마바사'; attempt += 1) {
      await caretAtEnd(p1)
      await sleep(150)
      for (let i = 0; i < 3; i += 1) await key('ArrowLeft', SHIFT)
      await waitFor(`window.getSelection().toString() === '마바사'`, 2000)
    }
    check('전제: 마지막 세 글자를 골랐다', (await selectedText()) === '마바사', await selectedText())
    // 화면의 선택이 편집기에 닿는 것은 다음 `selectionchange` 다 — 곧바로 키를 보내면 편집기는 한 글자 덜 고른 것으로 본다(사람의 손은 그보다 느리다)
    await sleep(200)
    await commentKey()
    check('★ 글을 고른 단축키는 글자 코멘트 창', (await there(TEXT_COMPOSER)) && (await textOf(TEXT_COMPOSER)).includes('마바사'), await textOf(TEXT_COMPOSER))
    check('취소', await press(`${TEXT_COMPOSER} button`, '취소'))

    // ④ 말풍선 → 패널의 그 스레드 → 답글 → 수가 는다.
    check('말풍선을 누른다', await press(MARK(p1), '1'))
    const THREAD = `${PANEL} [aria-label="코멘트 스레드"]`
    const p1Thread = `[...document.querySelectorAll('${THREAD}')].find((a) => a.textContent.includes('문단 전체 검토'))`
    check('★ 그 스레드가 패널에서 열린다', await waitFor(`(${p1Thread})?.className.includes('border-neutral-900')`, 8000), await textOf(PANEL))
    check('머리를 누른다(블록으로 간다)', await press(`${PANEL} [data-testid="comment-block-head"]`, '“가나다라'))
    await evaluate(`(${p1Thread}).setAttribute('data-km1', '1')`)
    check('답글을 연다', await press('[data-km1] button', '답글'))
    check('답글 칸', await press('[data-km1] textarea', ''))
    await typeText('답글입니다')
    check('답글을 남긴다', await press('[data-km1] button', '답글 남기기'))
    check('★ 답글 뒤 수가 는다', await markCount(p1, 2))
    await closePanel()

    // ⑤ ★ 코멘트가 달린 블록에서 한글을 조합해 친다.
    await caretAtEnd(p1)
    for (const step of ['ㅎ', '하', '한']) await send('Input.imeSetComposition', { text: step, selectionStart: 1, selectionEnd: 1 })
    await send('Input.insertText', { text: '한' })
    for (const step of ['ㄱ', '그', '글']) await send('Input.imeSetComposition', { text: step, selectionStart: 1, selectionEnd: 1 })
    await send('Input.insertText', { text: '글' })
    check('★ 조합한 글이 깨지지 않는다', await waitFor(`document.querySelector('${CONTENT(p1)}')?.textContent === '가나다라마바사한글'`, 5000), await textOf(CONTENT(p1)))
    check('칠과 말풍선은 그대로', (await painted(p1)) && (await markCount(p1, 2)))
    await sleep(800) // 협업 서버에 쌓일 시간

    // ⑥ 새로 읽어도 남는다.
    await open()
    check('★ 새로 읽어도 말풍선 둘', (await markCount(p1, 2)) && (await markCount(divider, 1)))
    check('칠도 남는다', (await painted(p1)) && (await painted(divider)) && !(await painted(p2)))
    await snap('km1-light.png')

    // ⑦ 블록을 여럿 고르면 항목이 없다.
    await caretAtEnd(p1)
    await key('Escape')
    await key('ArrowDown', SHIFT)
    check('전제: 두 블록을 골랐다', await waitFor(`document.querySelectorAll('.blk-editor .blk-selected').length === 2`, 3000))
    await commentKey()
    await sleep(300)
    check('★ 여러 블록의 단축키는 아무것도 열지 않는다', await evaluate(`!document.querySelector('${COMPOSER}') && !document.querySelector('${TEXT_COMPOSER}')`))
    await key('/', MOD)
    check('전제: 메뉴가 선다', await there(MENU))
    check('★ 여러 블록의 메뉴에는 "코멘트"가 없다', await evaluate(`![...document.querySelectorAll('${MENU} [role="menuitem"]')].some((e) => e.textContent.startsWith('코멘트'))`))
    await key('Escape')

    // ⑧ 어두운 테마 · 375px. 블록 선택의 파란 칠이 사진에 섞이지 않게 코멘트가 없는 문단에 캐럿을 둔다.
    await caretAtEnd(p2)
    await setDark(true)
    await snap('km1-dark.png')
    await setDark(false)
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
    const clear = `(() => { const m = document.querySelector('${MARK(p1)}'), c = document.querySelector('${CONTENT(p1)}'); if (!m || !c) return false
      const a = m.getBoundingClientRect(), b = c.getBoundingClientRect()
      return a.right <= document.documentElement.clientWidth && a.left >= b.right - parseFloat(getComputedStyle(c).paddingRight) - 1 })()`
    check('★ 375px — 말풍선이 화면 안 · 글을 가리지 않는다', await waitFor(clear, 8000), await evaluate(`JSON.stringify([document.querySelector('${MARK(p1)}')?.getBoundingClientRect(), document.querySelector('${CONTENT(p1)}')?.getBoundingClientRect()])`))
    await snap('km1-375.png')
    await setDark(true)
    await snap('km1-375-dark.png')
    await setDark(false)
    await send('Emulation.clearDeviceMetricsOverride')
    // 창이 넓어진 뒤 말풍선이 제자리에 다시 설 때까지 — 옛 좌표를 누르지 않는다
    await waitFor(`(() => { const m = document.querySelector('${MARK(divider)}'), c = document.querySelector('${CONTENT(divider)}'); return !!m && !!c && m.getBoundingClientRect().left >= c.getBoundingClientRect().right })()`, 8000)
    await waitStill(MARK(divider))

    // ⑨ 해결하면 사라진다 — 새로 읽지 않고.
    check('말풍선을 누른다', (await there(MARK(divider))) && (await press(MARK(divider), '1')))
    const dThread = `[...document.querySelectorAll('${THREAD}')].find((a) => a.textContent.includes('선이 두 개'))`
    check('스레드가 열린다', await waitFor(`!!(${dThread})`, 8000), await textOf(PANEL))
    await evaluate(`(${dThread}).setAttribute('data-km1-d', '1')`)
    await snap('km1-panel.png')
    check('해결한다', await press('[data-km1-d] button', '해결'))
    check('★ 해결하면 칠과 말풍선이 사라진다', (await gone(MARK(divider))) && !(await painted(divider)))
    check('다른 블록은 그대로', await markCount(p1, 2))
    await closePanel()

    // ⑩ 블록을 지우면 말풍선은 사라지고 패널에는 "원본 없음"으로 남는다.
    await caretAtEnd(p1)
    await key('Escape')
    await key('Delete')
    check('★ 지운 블록의 말풍선이 사라진다', await gone(MARK(p1)))

    // ⑪ 종류마다 — 글이 없거나 따로 그리는 블록(표 · 코드 · 콜아웃 · 접힌 토글 · 하위 페이지 줄 · 본문 안의 데이터베이스)에도 하나씩 선다.
    const kindsId = await makePage(`블록 코멘트 KM-1 종류 ${Date.now()}`)
    const row = (...texts) => ({ ...block(randomUUID(), 'table_row'), properties: { cells: texts.map((t) => [textRun(t)]) } })
    const kinds = { callout: randomUUID(), code: randomUUID(), table: randomUUID(), toggle: randomUUID(), inToggle: randomUUID() }
    await saveBody(kindsId, {
      blocks: [
        block(kinds.callout, 'callout', '콜아웃'),
        block(kinds.code, 'code', 'const a = 1'),
        { ...block(kinds.table, 'table'), children: [row('가', '나'), row('다', '라')] },
        { ...block(kinds.toggle, 'toggle', '토글'), children: [block(kinds.inToggle, 'paragraph', '토글 안')] },
      ],
    })
    kinds.page = await createPage({ title: [textRun('하위 페이지')], parentPageId: kindsId })
    kinds.database = (await api('POST', `/pages/${kindsId}/databases`, { name: '본문 안의 표' })).body.database.id
    for (const [kind, id] of Object.entries(kinds)) {
      const made = await api('POST', `/pages/${kindsId}/discussions`, { action: 'open', blockId: id, anchor: null, richText: [textRun(kind)] })
      if (made.status >= 300) check(`전제: ${kind} 에 코멘트를 단다`, false, `${made.status} ${JSON.stringify(made.body).slice(0, 200)}`)
    }
    const openKinds = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${kindsId}` })
      await waitHydrated('[data-testid="comment-panel-toggle"]', 20000)
    }
    await openKinds()
    const shown = ['callout', 'code', 'table', 'toggle', 'page', 'database']
    const missing = () => evaluate(`JSON.stringify(${JSON.stringify(shown.map((k) => [k, kinds[k]]))}.filter(([, id]) => {
      const m = document.querySelector(\`[data-testid="block-comment-mark"][data-block-comment-for="\${id}"]\`), c = document.querySelector(\`.blk-editor [data-block-id="\${id}"] > *:first-child\`)
      if (!m || !c) return true
      const a = m.getBoundingClientRect(), b = c.getBoundingClientRect()
      return a.bottom <= b.top || a.top >= b.bottom || a.right > document.documentElement.clientWidth
    }).map(([k]) => k))`)
    let left = ''
    for (let i = 0; i < 40 && (left = await missing()) !== '[]'; i += 1) await sleep(250)
    check('★ 종류마다 말풍선이 그 블록 옆에 선다', left === '[]', left)
    const boxed = await evaluate(`(() => { const c = document.querySelector('${CONTENT(kinds.callout)}'), s = (e) => getComputedStyle(e).backgroundImage; return JSON.stringify([s(c.parentElement) !== 'none', s(c) === 'none']) })()`)
    check('★ 콜아웃은 상자 전체를 칠한다', boxed === '[true,true]', boxed)
    check('전제: 펼친 토글 안의 블록에는 선다', await markCount(kinds.inToggle, 1))
    await clickSelector(`.blk-editor [data-block-id="${kinds.toggle}"] > * > .blk-toggle-arrow`)
    check('★ 접힌 토글 안의 블록에는 서지 않는다', await gone(MARK(kinds.inToggle)))
    await snap('km1-kinds.png')
    await setDark(true)
    await snap('km1-kinds-dark.png')
    await setDark(false)

    // ⑫ 잠긴 페이지 — 표시는 보이고 누르면 패널이 열린다.
    const locked = await api('PUT', `/pages/${kindsId}/lock`)
    check('전제: 페이지를 잠갔다', locked.status < 300, `${locked.status}`)
    await openKinds()
    check('전제: 편집할 수 없다', await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false'`, 15000))
    check('★ 잠긴 페이지에도 말풍선이 선다', await markCount(kinds.callout, 1))
    await waitStill(MARK(kinds.callout))
    check('★ 누르면 그 스레드가 열린다', (await press(MARK(kinds.callout), '1')) && (await waitFor(`document.querySelector('${PANEL}')?.textContent.includes('callout')`, 8000)), await textOf(PANEL))
    await snap('km1-locked.png')
  } catch (thrown) { await sectionThrew(thrown) } }
}
