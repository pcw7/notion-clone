import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, click, clickSelector, clickUntil, createUser, evaluate, fulfillPaused, inlineHeaders, joinAs, key, line,
    MOD, move, openTab, paragraphOf, pausedCount, press, readBody, rect, release, releasePaused, saveBody, sectionIf, sectionThrew,
    selected, send, session, SHIFT, textOf, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('본문 안의 표에서 바로 쓴다 (IB-1b · F-04-14)')) { try {
    // 정본 §3.5 [보강 IB-1] ⑥ ~ ⑩. 본문 안의 데이터베이스 자리에 데이터베이스 화면의 표가 그대로 선다 — 칸 · 새 행 · 더 보기 · 열. 편집기와 표의
    // 경계(포커스 · 되돌리기 · 끌기 · 키 · 빈 자리)와 떨어지는 길(미리보기)을 본다. 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const ALT = 1
    const titleCell = (prop, text) => ({ propertyId: prop, value: { type: 'title', title: [textRun(text)] } })
    /** 페이지 밑의 인라인 데이터베이스 — 제목과 숫자 열 · 행 n 개("<앞말> 1" …). */
    const inlineDb = async (page, name, n, word) => {
      const db = (await api('POST', `/pages/${page}/databases`, { name })).body.database
      const qty = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '수량', type: 'number' })).body.property.id
      const title = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const rows = []
      for (let i = 1; i <= n; i += 1) rows.push((await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [titleCell(title, `${word} ${i}`)] })).body.row.id)
      return { id: db.id, view: db.defaultViewId, source: db.dataSourceId, qty, title, rows }
    }
    const BOX = (id) => `[data-block-id="${id}"] .blk-database-preview`
    const CELL = (db, row, prop) => `${BOX(db.id)} tr[data-row-id="${row}"] td[data-property-id="${prop}"]`
    const INPUT = `.blk-inline-db [data-testid="db-cell-input"]`
    const tableUp = (id, ms = 20000) => waitFor(`document.querySelector('${BOX(id)}')?.dataset.state === 'ready' && !!document.querySelector('${BOX(id)} [data-testid="db-table"]')`, ms)
    const editable = () => waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
    const openPage = async (page) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      return editable()
    }
    /** 본문의 글 문단들 — 표 · 참조의 글은 넣지 않는다. */
    const paras = () => evaluate(`JSON.stringify([...document.querySelectorAll('.blk-editor [data-block-id]')].filter((e) => !e.querySelector('.blk-database-ref, .blk-page-ref')).map((e) => e.textContent))`)
    const order = () => evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id]')].map((e) => e.dataset.blockId).join()`)
    const active = () => evaluate(`JSON.stringify({ tag: document.activeElement?.tagName ?? null, testid: document.activeElement?.dataset?.testid ?? null, cell: document.activeElement?.dataset?.cell ?? null, value: document.activeElement?.value ?? null, cls: String(document.activeElement?.className ?? '').slice(0, 40) })`)
    const rowOnServer = async (db, row) => ((await api('GET', `/views/${db.view}/rows`)).body?.rows ?? []).find((r) => r.id === row) ?? null
    const until = async (read, ok, ms = 8000) => {
      let value = null
      for (let t = 0; t < ms; t += 150) {
        value = await read()
        if (ok(value)) return { ok: true, value }
        await sleep(150)
      }
      return { ok: false, value }
    }
    /** 칸을 고르고 Enter — 글 입력칸이 열리고 포커스를 갖는다. 막 선 표의 첫 클릭은 놓칠 수 있어 열릴 때까지. */
    const editCell = async (sel) => {
      for (let i = 0; i < 5; i += 1) {
        await waitHydrated(sel)
        await clickSelector(sel)
        await key('Enter')
        if (await waitFor(`document.activeElement?.matches('${INPUT}') && document.activeElement.closest('td') === document.querySelector(${JSON.stringify(sel)})`, 1500)) return true
      }
      return false
    }
    /** 글 문단의 끝에 캐럿. */
    const caretIn = async (id) => {
      for (let i = 0; i < 20; i += 1) {
        await clickSelector(`[data-block-id="${id}"] p`)
        await key('End')
        if (await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${id}"]')?.contains(window.getSelection()?.anchorNode ?? null)`, 500)) return true
      }
      return false
    }

    // 열리는 EventSource 를 센다 — 이 절 동안의 모든 새 문서에서
    const { identifier: watch } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
        window.__ibStreams = []
        window.EventSource = class extends EventSource { constructor(url, init) { super(url, init); window.__ibStreams.push(this) } }
        window.__ibHistory = []
        document.addEventListener('beforeinput', (e) => { if (e.inputType.startsWith('history')) window.__ibHistory.push(e.target?.classList?.contains('ProseMirror') ? 'host' : 'field') }, true)
        window.__ibNow = 0
        const realNow = Date.now.bind(Date)
        Date.now = () => realNow() + window.__ibNow
      ` })
    const front = randomUUID()
    const second = randomUUID()
    const last = randomUUID()
    const host = (await api('POST', '/pages', { title: `바로 쓰는 본문 ${stamp}`, privateTop: true })).body.page.id
    const child = (await api('POST', '/pages', { title: `하위 처음 ${stamp}`, parentPageId: host })).body.page.id
    await saveBody(host, { blocks: [paragraphOf(front, '앞 글'), paragraphOf(second, '둘째 글'), { id: child, type: 'page', title: [], properties: {}, format: {}, children: [] }, paragraphOf(last, '끝 글')] })
    const db = await inlineDb(host, `바로 쓰는 표 ${stamp}`, 12, '행')
    const [r1, r2, r3] = db.rows
    const started = Date.now()
    try {
      // ── ① 표가 선다 · 칸 · 새 행 · 더 보기 · 열 ──
      await openPage(host)
      const up = await tableUp(db.id)
      const shape = JSON.parse(await evaluate(`JSON.stringify({ heads: ${inlineHeaders(BOX(db.id))}, rows: document.querySelectorAll('${BOX(db.id)} tbody tr[data-row-id]').length, old: !!document.querySelector('${BOX(db.id)} .blk-database-table'), add: !!document.querySelector('${BOX(db.id)} [data-testid="db-add-column"]') })`))
      check('★ 본문의 데이터베이스 자리에 데이터베이스 화면의 표가 선다 — 열 이름 · 처음 10행 · 열 더하기(미리보기가 아니다)',
        up && shape.heads.length === 2 && shape.heads[1] === '수량' && shape.rows === 10 && !shape.old && shape.add, JSON.stringify(shape))

      const edited = await editCell(CELL(db, r1, db.qty))
      await typeText('41')
      await key('Enter')
      const saved = await until(() => rowOnServer(db, r1), (row) => row?.properties?.[db.qty]?.number === 41)
      check('★ 본문의 표에서 칸을 고치면 서버에 남는다', edited && saved.ok, JSON.stringify({ edited, number: saved.value?.properties?.[db.qty] }))

      await clickSelector(`${BOX(db.id)} [data-testid="db-load-more"]`)
      check('★ 더 보기 — 나머지 두 행이 그 자리에', await waitFor(`document.querySelectorAll('${BOX(db.id)} tbody tr[data-row-id]').length === 12`, 8000))

      await clickSelector(`${BOX(db.id)} [data-testid="db-add-row"]`)
      const opened = await waitFor(`document.activeElement?.matches('${INPUT}')`, 8000)
      await typeText('본문에서 만든 행')
      await key('Enter')
      const made = await until(async () => (await api('GET', `/views/${db.view}/rows`)).body?.rows ?? [], (rows) => rows.some((r) => r.title === '본문에서 만든 행'))
      check('★ 새 행 — 제목 칸이 바로 열리고 친 제목으로 서버에 선다', opened && made.ok && made.value.length === 13, JSON.stringify({ opened, titles: made.value?.map((r) => r.title) }))

      await clickUntil(`${BOX(db.id)} [data-testid="db-add-column"]`, `document.activeElement?.getAttribute('aria-label') === '속성 이름'`)
      await typeText('본문 열')
      await clickSelector('[data-testid="db-add-column-form"] button[type="submit"]')
      const columned = await waitFor(`${inlineHeaders(BOX(db.id))}.includes('본문 열')`, 8000)
      const added = await evaluate(`[...document.querySelectorAll('${BOX(db.id)} th[data-property-id]')].find((e) => e.textContent.includes('본문 열'))?.dataset.propertyId ?? null`)
      await clickUntil(`${BOX(db.id)} th[data-property-id="${added}"] [data-testid="db-column-menu"]`, `!!document.querySelector('[data-testid="db-column-rename"]')`)
      await clickSelector('[data-testid="db-column-rename"]')
      await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 새 이름'`, 3000)
      await evaluate(`document.activeElement.select()`)
      await typeText('고친 열')
      await clickSelector('[data-testid="db-column-rename-save"]')
      const renamed = await waitFor(`${inlineHeaders(BOX(db.id))}.includes('고친 열') && !${inlineHeaders(BOX(db.id))}.includes('본문 열')`, 10000)
      const columns = ((await api('GET', `/views/${db.view}`)).body?.view?.columns ?? []).map((c) => c.name)
      check('★ 열 더하기 · 이름 바꾸기 — 그 자리에서 바뀌고 서버에도', columned && renamed && columns.includes('고친 열') && !columns.includes('본문 열'), JSON.stringify({ columned, renamed, columns }))
      // 열 이름을 고치면 표가 새로 선다 — 포커스를 잃은 뒤 친 글이 본문에 들어가지 않는다
      await sleep(600)
      const calm = await paras()
      await typeText('샌글')
      check('표가 새로 선 뒤 그대로 친 글이 본문에 들어가지 않는다', (await paras()) === calm && !calm.includes('샌글'), await paras())

      // ── ② 치는 중에 노드 뷰가 다시 만들어질 일 ──
      await tableUp(db.id)
      const SUB = `.blk-editor .blk-page-ref .blk-page-link`
      check('전제 — 본문에 하위 페이지 줄이 있다', await waitFor(`(document.querySelector('${SUB}')?.textContent ?? '').includes(${JSON.stringify(`하위 처음 ${stamp}`)})`, 10000), await textOf(SUB))
      const bodyBefore = await paras()
      await editCell(CELL(db, r2, db.title))
      await typeText(' 초안')
      await evaluate(`window.__ibTable = document.querySelector('${BOX(db.id)} [data-testid="db-table"]'); window.__ibBox = document.querySelector('${BOX(db.id)}')`)
      await api('PATCH', `/pages/${child}`, { title: `하위 둘째 ${stamp}` })
      const tree = `nav[aria-label="페이지 트리"] a[href$="/${child}"]`
      // 사이드바가 따라온 뒤 1.5초 — 편집기의 이름 맵도 받았을 때다(트리 신호 하나가 둘 다 깨운다)
      await waitFor(`(document.querySelector('${tree}')?.textContent ?? '').includes('둘째')`, 9000)
      await sleep(1500)
      const mid = JSON.parse(await active())
      await typeText('를 이어')
      const after = JSON.parse(await active())
      check('★ 칸에 치는 중 하위 페이지의 이름이 바뀌어도 초안 · 포커스가 남고 이어 친 글이 그 칸에 — 본문에는 없다',
        mid.testid === 'db-cell-input' && mid.value.endsWith(' 초안') && after.value.endsWith(' 초안를 이어') && (await paras()) === bodyBefore, JSON.stringify({ mid, after, paras: await paras() }))
      check('포커스가 표에 있는 동안은 노드 뷰를 다시 만들지 않는다(이름은 아직 옛것)', (await evaluate(`window.__ibBox === document.querySelector('${BOX(db.id)}')`)) && (await textOf(SUB)).includes('처음'), await textOf(SUB))
      await key('Enter')
      await caretIn(front)
      check('★ 포커스가 표를 떠나면 미룬 이름이 선다 — 상자는 새것이고 표는 그대로(새로 서지 않았다)',
        (await waitFor(`(document.querySelector('${SUB}')?.textContent ?? '').includes('둘째')`, 8000))
          && (await evaluate(`window.__ibBox !== document.querySelector('${BOX(db.id)}') && window.__ibTable === document.querySelector('${BOX(db.id)} [data-testid="db-table"]')`)),
        await textOf(SUB))
      check('고친 칸이 서버에', (await until(() => rowOnServer(db, r2), (row) => row?.title === '행 2 초안를 이어')).ok)

      await editCell(CELL(db, r3, db.title))
      await send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 })
      await api('PATCH', `/pages/${child}`, { title: `하위 셋째 ${stamp}` })
      await waitFor(`(document.querySelector('${tree}')?.textContent ?? '').includes('셋째')`, 9000)
      await sleep(1500)
      const composing = JSON.parse(await active())
      await send('Input.insertText', { text: '한글' })
      const composed = JSON.parse(await active())
      check('★ 한글을 조합하는 중에도 — 조합이 끊기지 않고 그 칸에서 끝난다(본문에는 없다)',
        composing.testid === 'db-cell-input' && composing.value === '행 3한' && composed.value === '행 3한글' && (await paras()) === bodyBefore, JSON.stringify({ composing, composed, paras: await paras() }))
      await key('Enter')

      // ── ③ 끌기 ──
      const rowsNow = () => evaluate(`[...document.querySelectorAll('${BOX(db.id)} tbody tr[data-row-id]')].map((e) => e.dataset.rowId).join()`)
      const blocksBefore = await order()
      const GRIP = `${BOX(db.id)} tr[data-row-id="${r3}"] [data-testid="db-row-grip"]`
      await evaluate(`document.querySelector('${BOX(db.id)}').scrollIntoView({ block: 'center' })`)
      await waitFor(`document.querySelectorAll('${BOX(db.id)} tbody tr[data-row-id]').length >= 10`, 5000)
      await move(5, 5)
      const from = await rect(GRIP)
      const to = await rect(CELL(db, r1, db.title))
      const gx = from.x + from.w / 2
      const gy = from.y + from.h / 2
      await move(gx, gy)
      await press(gx, gy)
      for (let i = 1; i <= 10; i += 1) {
        await move(gx, gy + ((to.y + 3) - gy) * i / 10, true)
        await sleep(16)
      }
      await release(gx, to.y + 3)
      const movedRow = await waitFor(`document.querySelector('${BOX(db.id)} tbody tr[data-row-id]')?.dataset.rowId === ${JSON.stringify(r3)} && !document.querySelector('${BOX(db.id)} [data-testid="db-table"][aria-busy]')`, 8000)
      check('★ 행 손잡이를 끌면 행이 옮겨지고 본문의 블록 차례는 그대로', movedRow && (await order()) === blocksBefore, JSON.stringify({ rows: (await rowsNow()).slice(0, 120), same: (await order()) === blocksBefore }))

      // 블록을 화살표로 고른 채(편집기는 골라진 원자 블록을 끌 수 있게 만든다) Enter 로 들어와, 칸의 글을 끌어 고른다
      await caretIn(last)
      const viaArrow = await evaluate(`document.querySelector('[data-block-id="${last}"]')?.nextElementSibling?.querySelector('.blk-page-ref, .blk-database-ref') !== null`)
      for (let i = 0; i < 4 && !(await evaluate(`!!document.querySelector('.blk-database-ref.ProseMirror-selectednode, .blk-selected .blk-database-ref')`)); i += 1) {
        await key('ArrowDown')
        await sleep(80)
      }
      const picked = await evaluate(`!!document.querySelector('.blk-database-ref.ProseMirror-selectednode, .blk-selected .blk-database-ref')`)
      await key('Enter')
      const inFirst = await waitFor(`document.activeElement?.dataset?.cell === '0:0' && !!document.activeElement.closest('${BOX(db.id)}')`, 3000)
      check('★ 블록을 고르고 Enter → 표의 첫 칸', viaArrow && picked && inFirst, JSON.stringify({ viaArrow, picked, active: JSON.parse(await active()) }))
      await key('Enter')
      await waitFor(`document.activeElement?.matches('${INPUT}')`, 3000)
      await evaluate(`document.activeElement.setSelectionRange(0, 0)`)
      const field = await rect(INPUT)
      await move(field.x + 10, field.y + field.h / 2)
      await press(field.x + 10, field.y + field.h / 2)
      for (let i = 1; i <= 8; i += 1) {
        await move(field.x + 10 + i * 12, field.y + field.h / 2, true)
        await sleep(16)
      }
      await release(field.x + 106, field.y + field.h / 2)
      const marked = JSON.parse(await evaluate(`JSON.stringify({ from: document.activeElement?.selectionStart ?? null, to: document.activeElement?.selectionEnd ?? null, len: document.activeElement?.value?.length ?? null, input: !!document.activeElement?.matches('${INPUT}') })`))
      check('★ 입력칸에서 글을 끌면 글이 골라진다(블록 끌기가 되지 않는다)', marked.input && marked.to - marked.from >= 3 && (await order()) === blocksBefore, JSON.stringify(marked))
      // Esc 세 번 — 편집 취소 → 고르기 풀기 → 나가서 블록
      await key('Escape')
      const stillIn = await evaluate(`!!document.activeElement?.closest('.blk-inline-db') && !document.querySelector('${INPUT}')`)
      let escapes = 0
      while (escapes < 3 && !(await evaluate(`document.activeElement?.classList.contains('ProseMirror') === true`))) {
        await key('Escape')
        escapes += 1
        await sleep(60)
      }
      check('★ Esc — 편집이 먼저 닫히고(표 안) · 그다음 나와 그 블록이 골라진다',
        stillIn && (await evaluate(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${db.id}"]')?.classList.contains('blk-selected')`)),
        JSON.stringify({ stillIn, escapes, active: JSON.parse(await active()), selected: await selected() }))

      // 왼쪽 핸들로 블록 끌기 — 표를 쓴 뒤에도
      await evaluate(`document.querySelector('[data-block-id="${front}"]').scrollIntoView({ block: 'center' })`)
      const nameLine = await rect(`[data-block-id="${db.id}"] .blk-database-link`)
      await move(nameLine.x + 20, nameLine.y + nameLine.h / 2)
      await waitFor(`(() => { const g = document.querySelector('.blk-gutter-grip')?.getBoundingClientRect(); return !!g && Math.abs(g.y - ${nameLine.y}) < 20 })()`, 3000)
      const grip = await rect('.blk-gutter-grip')
      const top = await line(front)
      const bx = grip.x + grip.w / 2
      const by = grip.y + grip.h / 2
      await move(bx, by)
      await press(bx, by)
      for (let i = 1; i <= 12; i += 1) {
        await move(bx + (top.x + 20 - bx) * i / 12, by + (top.y + 2 - by) * i / 12, true)
        await sleep(16)
      }
      await release(top.x + 20, top.y + 2)
      const firstBlock = await waitFor(`document.querySelector('.blk-editor [data-block-id]')?.dataset.blockId === ${JSON.stringify(db.id)}`, 5000)
      check('★ 그 뒤에도 왼쪽 핸들로 블록을 끌면 옮겨지고 표가 새 자리에 서 있다(표는 새로 서지 않았다)',
        firstBlock && (await evaluate(`!!document.querySelector('${BOX(db.id)} [data-testid="db-table"]') && window.__ibTable === document.querySelector('${BOX(db.id)} [data-testid="db-table"]')`)), await order())

      // ── ④ 되돌리기 · 빈 자리 ──
      await caretIn(second)
      await typeText(' 본문글')
      const typed = await paras()
      await waitHydrated(CELL(db, r1, db.qty))
      await clickSelector(CELL(db, r1, db.qty))
      await evaluate(`window.__ibHistory = []`)
      await key('z', MOD)
      await sleep(300)
      check('★ 본문에 글을 치고 칸을 고른 뒤 Ctrl/Cmd+Z — 본문 글은 그대로(브라우저는 편집 호스트를 되돌리려 한다)',
        typed.includes('본문글') && (await paras()) === typed && (await evaluate(`window.__ibHistory.includes('host')`)), JSON.stringify({ paras: await paras(), history: await evaluate(`window.__ibHistory`) }))
      await editCell(CELL(db, r1, db.title))
      await typeText('가')
      await key('z', MOD)
      await sleep(120)
      const undone = JSON.parse(await active())
      await evaluate(`window.__ibHistory = []`)
      for (let i = 0; i < 3; i += 1) {
        await key('z', MOD)
        await sleep(120)
      }
      check('★ 입력칸의 Ctrl/Cmd+Z 는 친 글자를 되돌리고 · 되돌릴 것이 떨어진 뒤 더 눌러도 본문은 그대로',
        undone.value === '행 1' && (await paras()) === typed && (await evaluate(`window.__ibHistory.includes('host')`)), JSON.stringify({ undone, paras: await paras(), history: await evaluate(`window.__ibHistory`) }))
      await key('Escape')

      const blank = JSON.parse(await evaluate(`(() => {
          const r = document.querySelector('${BOX(db.id)} .blk-inline-db').getBoundingClientRect()
          for (let y = r.bottom - 3; y > r.top; y -= 4) for (let x = r.left + r.width / 2; x < r.right - 2; x += 9) {
            const hit = document.elementFromPoint(x, y)
            if (hit !== null && hit.closest('.blk-inline-db') !== null && hit.closest('button, a, input, td, th, [tabindex="0"]') === null) return JSON.stringify({ x, y, on: hit.tagName + '.' + String(hit.className).slice(0, 30) })
          }
          return 'null'
        })()`))
      if (blank !== null) await click(blank.x, blank.y)
      await typeText('빈자리글')
      check('★ 표의 빈 자리를 누르고 친 글이 본문에 들어가지 않는다 — 포커스는 표의 자리에', blank !== null && (await paras()) === typed
        && (await evaluate(`document.activeElement?.classList.contains('blk-inline-db') === true`)), JSON.stringify({ blank, active: JSON.parse(await active()), paras: await paras() }))

      // ── ⑤ 피할 수 없는 다시 만들기 — 다른 탭이 이 블록을 옮긴다(치던 칸 · 글 선택 · 포커스) ──
      const movedByOther = async (label) => {
        await editCell(CELL(db, r1, db.title))
        await typeText(' 남은초안')
        await evaluate(`document.activeElement.setSelectionRange(1, 3); window.__ibBox = document.querySelector('${BOX(db.id)}')`)
        let moved = false
        let there = null
        const tab = await openTab(`${BASE}/w/${workspaceId}/${host}`)
        try {
          await tab.waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true' && !!document.querySelector('[data-block-id="${second}"] p')`, 20000)
          await tab.waitFor(`document.querySelector('section[aria-label="본문"]')?.dataset.online === 'true'`, 15000)
          // 그 탭의 표도 선 뒤에 잰다 — 늦게 서면 그 아래 문단이 밀린다
          await tab.evaluate(`document.querySelector('${BOX(db.id)}').scrollIntoView({ block: 'center' })`)
          await tab.waitFor(`!!document.querySelector('${BOX(db.id)} td[data-cell="0:0"]')`, 15000)
          // Esc 로 글 블록을 고르고 화살표로 데이터베이스를 고른 뒤 옮긴다
          const press2 = async (name, code, vk, modifiers = 0) => {
            await tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
            await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
            await sleep(60)
          }
          for (let i = 0; i < 5; i += 1) {
            await tab.evaluate(`document.querySelector('[data-block-id="${front}"] p').scrollIntoView({ block: 'center' })`)
            await sleep(200)
            const at = await tab.evaluate(`(() => { const r = document.querySelector('[data-block-id="${front}"] p').getBoundingClientRect(); return { x: r.x + 12, y: r.y + r.height / 2 } })()`)
            await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: 1 })
            await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1 })
            if (await tab.waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${front}"]').contains(getSelection().anchorNode)`, 1000)) break
          }
          await press2('Escape', 'Escape', 27)
          for (let i = 0; i < 4 && !(await tab.evaluate(`document.querySelector('[data-block-id="${db.id}"]')?.classList.contains('blk-selected')`)); i += 1) {
            const below = await tab.evaluate(`(() => { const ids = [...document.querySelectorAll('.blk-editor [data-block-id]')].map((e) => e.dataset.blockId); const s = document.querySelector('.blk-selected')?.dataset.blockId; return ids.indexOf(${JSON.stringify(db.id)}) > ids.indexOf(s) })()`)
            await press2(below ? 'ArrowDown' : 'ArrowUp', below ? 'ArrowDown' : 'ArrowUp', below ? 40 : 38)
          }
          there = await tab.evaluate(`[...document.querySelectorAll('.blk-selected')].map((e) => e.dataset.blockId).join()`)
          // 한 칸 옮기면 편집기는 둘 중 하나의 노드 뷰만 새로 만든다(이웃일 수도 있다) — 이 블록의 상자가 새것이 될 때까지 위아래로
          for (let i = 0; i < 4 && !(await evaluate(`window.__ibBox !== document.querySelector('${BOX(db.id)}')`)); i += 1) {
            const at = await order()
            const up = at.split(',').indexOf(db.id) > 0
            await press2(up ? 'ArrowUp' : 'ArrowDown', up ? 'ArrowUp' : 'ArrowDown', up ? 38 : 40, MOD | SHIFT)
            moved = (await waitFor(`[...document.querySelectorAll('.blk-editor [data-block-id]')].map((e) => e.dataset.blockId).join() !== ${JSON.stringify(at)}`, 8000)) || moved
          }
        } finally {
          await tab.close()
        }
        await sleep(200)
        const now = JSON.parse(await evaluate(`JSON.stringify({ input: !!document.activeElement?.matches('${INPUT}'), value: document.activeElement?.value ?? null, from: document.activeElement?.selectionStart ?? null, to: document.activeElement?.selectionEnd ?? null, newBox: window.__ibBox !== document.querySelector('${BOX(db.id)}') })`))
        const bodyNow = await paras()
        await typeText('X')
        const then = JSON.parse(await active())
        check(`★ ${label} — 치던 칸의 초안 · 포커스 · 글 선택이 남고 이어 친 글이 그 칸에(본문에는 없다)`,
          moved && now.newBox && now.input && now.value.endsWith(' 남은초안') && now.from === 1 && now.to === 3 && then.value === `${now.value[0]}X${now.value.slice(3)}` && (await paras()) === bodyNow,
          JSON.stringify({ moved, pickedThere: there === db.id, now, then, paras: await paras() }))
        await key('Escape')
      }
      await movedByOther('다른 탭이 그 블록을 옮겨 노드 뷰가 새로 만들어져도')
      check('이 페이지가 부른 답에 no-store 가 없다(뒤로 가기 캐시를 막지 않는다)', e2e.cdp.noStoreResponses(started).filter((r) => !r.startsWith('/api/ai')).length === 0, JSON.stringify(e2e.cdp.noStoreResponses(started)))

      // moveBefore 가 없는 브라우저 — 떼었다 붙이고 되돌리는 길
      const { identifier: noMove } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `delete Element.prototype.moveBefore` })
      try {
        await openPage(host)
        await tableUp(db.id)
        check('전제 — moveBefore 가 없는 페이지다', await evaluate(`!('moveBefore' in document.body)`))
        await movedByOther('moveBefore 가 없는 브라우저에서도')
      } finally {
        await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: noMove })
      }

      // 서버의 본문 — 표에서 한 일(치기 · 되돌리기 · 조합 · 빈 자리)이 하나도 새지 않았다: 글 문단은 본문에 친 것뿐이고 블록은 그대로다
      const stored = (await until(() => readBody(host), (body) => JSON.stringify(body.doc).includes('본문글'))).value.doc.blocks
        .map((b) => (b.type === 'paragraph' ? b.title.map((r) => r.plain_text).join('') : b.type)).sort()
      check('★ 서버의 본문에는 본문에 친 글만 있다 — 표에서 친 것 · 되돌린 것이 하나도 들어가지 않았다',
        JSON.stringify(stored) === JSON.stringify(['앞 글', '둘째 글 본문글', '끝 글', 'page', 'database'].sort()), JSON.stringify(stored))

      // 데이터베이스 화면에도
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      check('★ 본문에서 고친 값 · 만든 행 · 고친 열 이름이 데이터베이스 화면에도', await waitFor(`(() => {
          const t = document.querySelector('main [data-testid="db-table"]')
          return !!t && (t.querySelector('tr[data-row-id="${r1}"] td[data-property-id="${db.qty}"]')?.textContent ?? '').includes('41') && t.textContent.includes('본문에서 만든 행') && t.textContent.includes('고친 열')
        })()`, 15000))

      // ── ⑥ 여럿 · 다시 읽는 때 ──
      const many = (await api('POST', '/pages', { title: `표 셋 ${stamp}`, privateTop: true })).body.page.id
      const filler = Array.from({ length: 40 }, (_, i) => paragraphOf(randomUUID(), `채움 ${i}`))
      await saveBody(many, { blocks: filler })
      const trio = [await inlineDb(many, '셋의 하나', 2, '하나'), await inlineDb(many, '셋의 둘', 2, '둘'), await inlineDb(many, '셋의 셋', 12, '셋')]
      await openPage(many)
      await sleep(800)
      check('화면에 들기 전에는 읽지 않는다', (await evaluate(`performance.getEntriesByType('resource').filter((e) => /\\/databases\\/[^/]+\\/screen/.test(e.name)).length`)) === 0
        && (await evaluate(`document.querySelector('${BOX(trio[0].id)}')?.dataset.state`)) === 'loading')
      await evaluate(`document.querySelector('[data-block-id="${trio[2].id}"]').scrollIntoView({ block: 'end' })`)
      let allUp = true
      for (const one of trio) {
        await evaluate(`document.querySelector('${BOX(one.id)}').scrollIntoView({ block: 'center' })`)
        allUp = (await tableUp(one.id)) && allUp
      }
      await sleep(1200)
      const streams = JSON.parse(await evaluate(`JSON.stringify(window.__ibStreams.filter((s) => s.readyState !== 2).map((s) => s.url))`))
      check('★ 표 셋인 본문에서 열린 구독(EventSource)은 하나뿐이다(IB-1c)', allUp && streams.length === 1, JSON.stringify({ allUp, streams }))

      // 꺼진 표(옆의 표를 눌러 그쪽이 켜져 있다)를 다른 요청이 고친다 — 화면 밖으로 나갔다 다시 든다. 15초가 안 됐으면 그대로 · 지났으면(시계를
      // 앞당긴다) 새 값. 켜진 표가 바로 따라오는 것은 IB-1c 의 절이 본다
      const watched = trio[0]
      const firstCell = CELL(watched, watched.rows[0], watched.title)
      /** 가운데 표를 눌러 켠다 — 위아래의 두 표는 꺼진다. */
      const middleOn = async () => {
        await clickSelector(CELL(trio[1], trio[1].rows[0], trio[1].title))
        return waitFor(`!!document.querySelector('${BOX(trio[1].id)} [data-live]') && document.querySelectorAll('[data-live]').length === 1`, 3000)
      }
      check('전제 — 누른 표가 켜지고 다른 표는 꺼진다', await middleOn())
      const away = async () => {
        await evaluate(`window.scrollTo(0, 0)`)
        await waitFor(`document.querySelector('${BOX(watched.id)}').getBoundingClientRect().top > innerHeight + 10`, 3000)
        await sleep(300)
        await evaluate(`document.querySelector('${BOX(watched.id)}').scrollIntoView({ block: 'center' })`)
      }
      await api('PATCH', `/rows/${watched.rows[0]}`, { cells: [titleCell(watched.title, '남이 고친 제목')] })
      await away()
      await sleep(1200)
      const early = await textOf(firstCell)
      await evaluate(`window.__ibNow = 16000`)
      await away()
      const fresh = await waitFor(`(document.querySelector('${firstCell}')?.textContent ?? '').includes('남이 고친 제목')`, 8000)
      check('★ 다른 요청이 고친 값 — 15초가 지나 다시 화면에 들면 선다(그 전에는 그대로)', !(early ?? '').includes('남이 고친') && fresh, JSON.stringify({ early, now: await textOf(firstCell) }))
      // 달라진 것이 없으면 다시 읽어도 표는 새로 서지 않는다(읽기는 정말 나갔다)
      const reads = () => evaluate(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/databases/${watched.id}/screen')).length`)
      await evaluate(`document.querySelector('${firstCell}').closest('table').__ibSame = true`)
      const readsBefore = await reads()
      await evaluate(`window.__ibNow = 32000`)
      await away()
      for (let i = 0; i < 50 && (await reads()) === readsBefore; i += 1) await sleep(100)
      await sleep(500)
      check('★ 달라진 것이 없으면 다시 읽어도 표가 새로 서지 않는다', (await reads()) > readsBefore && (await evaluate(`document.querySelector('${firstCell}').closest('table').__ibSame === true`)),
        JSON.stringify({ readsBefore, after: await reads() }))
      // 더 불러 둔 표는 다시 읽어도 줄어들지 않는다
      const long = trio[2]
      await evaluate(`document.querySelector('${BOX(long.id)}').scrollIntoView({ block: 'center' })`)
      await waitHydrated(`${BOX(long.id)} [data-testid="db-load-more"]`)
      await clickSelector(`${BOX(long.id)} [data-testid="db-load-more"]`)
      await waitFor(`document.querySelectorAll('${BOX(long.id)} tbody tr[data-row-id]').length === 12`, 8000)
      await middleOn()
      await api('PATCH', `/rows/${long.rows[11]}`, { cells: [titleCell(long.title, '남이 고친 끝 행')] })
      await caretIn(filler[0].id)
      await evaluate(`window.__ibNow = 56000`)
      // 켜진 가운데 표와 함께 든다 — 혼자 들면 그 표가 켜져 구독으로 따라온다(여기서 보려는 길이 아니다)
      await evaluate(`document.querySelector('${BOX(trio[1].id)}').scrollIntoView({ block: 'start' })`)
      check('더 불러 둔 표는 다시 읽어도 줄어들지 않고 새 값이 선다', (await waitFor(`(document.querySelector('${CELL(long, long.rows[11], long.title)}')?.textContent ?? '').includes('남이 고친 끝 행')`, 8000))
        && (await evaluate(`document.querySelectorAll('${BOX(long.id)} tbody tr[data-row-id]').length`)) === 12, await textOf(CELL(long, long.rows[11], long.title)))

      // ── ⑦ 제안 모드 · 구조 잠금 ──
      await evaluate(`document.querySelector('${BOX(watched.id)}').scrollIntoView({ block: 'center' })`)
      const NOTE = `${BOX(watched.id)} [data-testid="inline-db-suggesting"]`
      for (let i = 0; i < 4 && !(await evaluate(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`)); i += 1) {
        await key('s', MOD | SHIFT | ALT)
        await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 2000)
      }
      await clickSelector(firstCell)
      await key('Enter')
      await sleep(300)
      const closed = JSON.parse(await evaluate(`JSON.stringify({ note: !!document.querySelector('${NOTE}'), add: !!document.querySelector('${BOX(watched.id)} [data-testid="db-add-row"]'), column: !!document.querySelector('${BOX(watched.id)} [data-testid="db-add-column"]'), input: !!document.querySelector('${INPUT}') })`))
      check('★ 제안 모드에서는 읽기 전용 — 안내 한 줄 · 새 행 · 열 더하기가 없고 칸이 열리지 않는다', closed.note && !closed.add && !closed.column && !closed.input, JSON.stringify(closed))
      await clickSelector('[data-testid="suggestion-mode-pill"] button[aria-label="제안 모드 끄기"]')
      check('끄면 다시 고칠 수 있다', (await waitFor(`!document.querySelector('${NOTE}') && !!document.querySelector('${BOX(watched.id)} [data-testid="db-add-row"]')`, 3000)) && (await editCell(firstCell)))
      await key('Escape')
      await api('PUT', `/databases/${watched.id}/lock`)
      await openPage(many)
      await evaluate(`document.querySelector('${BOX(watched.id)}').scrollIntoView({ block: 'center' })`)
      await tableUp(watched.id)
      const lockedShape = JSON.parse(await evaluate(`JSON.stringify({ mark: !!document.querySelector('${BOX(watched.id)} [data-testid="inline-db-locked"]'), column: !!document.querySelector('${BOX(watched.id)} [data-testid="db-add-column"]'), add: !!document.querySelector('${BOX(watched.id)} [data-testid="db-add-row"]') })`))
      check('★ 구조 잠금 — 잠김 표시 · 열 더하기가 없고 · 새 행과 칸 고치기는 된다', lockedShape.mark && !lockedShape.column && lockedShape.add && (await editCell(firstCell)), JSON.stringify(lockedShape))
      await key('Escape')

      // ── ⑧ 떨어지는 길 — 처음 읽기에 실패하면 읽기 전용 미리보기 · 옆의 것은 그대로 선다 ──
      const fall = (await api('POST', '/pages', { title: `떨어지는 길 ${stamp}`, privateTop: true })).body.page.id
      await saveBody(fall, { blocks: [paragraphOf(randomUUID(), '앞')] })
      const chart = await inlineDb(fall, '차트', 2, '막대')
      const board = await inlineDb(fall, '보드', 2, '보드')
      const stageOf = async (one) => (await api('POST', `/data-sources/${one.source}/properties`, { name: '단계', type: 'select' })).body.property.id
      await api('PATCH', `/views/${chart.view}`, { type: 'chart', groupBy: { property_id: await stageOf(chart) } })
      await api('PATCH', `/views/${board.view}`,{ type: 'board', groupBy: { property_id: await stageOf(board) } })
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern: `*/databases/${chart.id}/screen*`, requestStage: 'Request' }] })
      try {
        await openPage(fall)
        for (let i = 0; i < 200 && pausedCount() < 1; i += 1) await sleep(50)
        await fulfillPaused(500, { error: 'internal' })
      } finally {
        await send('Fetch.disable').catch(() => undefined)
        await releasePaused().catch(() => undefined)
        await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      }
      const PREVIEWED = (one) => `document.querySelector('${BOX(one.id)}')?.dataset.state === 'ready' && document.querySelectorAll('${BOX(one.id)} .blk-database-table tbody tr').length === 2 && !document.querySelector('${BOX(one.id)} [data-testid="db-table"]')`
      const c = await waitFor(PREVIEWED(chart), 15000)
      const b = await waitFor(`document.querySelectorAll('${BOX(board.id)} [data-testid="db-board"] [data-testid="db-board-card"]').length === 2 && !document.querySelector('${BOX(board.id)} .blk-database-table')`, 15000)
      const fell = [await textOf(BOX(chart.id)), await textOf(BOX(board.id))]
      await openPage(fall)
      const drawn = await waitFor(`!!document.querySelector('${BOX(chart.id)} [data-testid="db-chart"]') && !document.querySelector('${BOX(chart.id)} .blk-database-table')`, 15000)
      check('★ 처음 읽기에 실패한 것은 읽기 전용 미리보기(떨어지는 길) · 옆의 보드는 그대로 · 다시 열면 차트도 데이터베이스 화면의 것으로 선다', c && b && drawn, JSON.stringify({ c, b, drawn, fell }))

      // ── ⑨ 볼 수만 있는 사람 · 원본을 못 보는 연결 ──
      const mate = await joinAs(workspaceId, await createUser(`본문 표 동료 ${stamp}`), 'member')
      const secret = (await api('POST', '/databases', { name: `숨긴 원본 ${stamp}`, privateTop: true })).body.database
      const secretTitle = (await api('GET', `/views/${secret.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      await api('POST', `/data-sources/${secret.dataSourceId}/properties`, { name: '숨긴 열', type: 'number' })
      await api('POST', `/views/${secret.defaultViewId}/rows`, { cells: [titleCell(secretTitle, '숨긴 행')] })
      const linked = (await api('POST', `/pages/${fall}/databases`, { linkedDataSourceId: secret.dataSourceId })).body.database
      const plain = await inlineDb(fall, '보기만 하는 표', 2, '보기')
      await api('POST', `/pages/${fall}/access`, { action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'view' })
      await openPage(fall)
      check('전제 — 원본을 보는 사람에게는 연결된 표가 선다(원본의 행 · 열)', (await tableUp(linked.id)) && /숨긴 열[^]*숨긴 행/.test((await textOf(BOX(linked.id))) ?? ''), await textOf(BOX(linked.id)))
      try {
        await browseAs(mate.token)
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${fall}` })
        await evaluate(`document.querySelector('${BOX(plain.id)}')?.scrollIntoView({ block: 'center' })`).catch(() => undefined)
        const seenByMate = await tableUp(plain.id)
        await waitHydrated(CELL(plain, plain.rows[0], plain.title))
        await clickSelector(CELL(plain, plain.rows[0], plain.title))
        await key('Enter')
        await sleep(300)
        const view = JSON.parse(await evaluate(`JSON.stringify({ rows: document.querySelectorAll('${BOX(plain.id)} tbody tr[data-row-id]').length, add: !!document.querySelector('${BOX(plain.id)} [data-testid="db-add-row"]'), column: !!document.querySelector('${BOX(plain.id)} [data-testid="db-add-column"]'), grip: !!document.querySelector('${BOX(plain.id)} [data-testid="db-row-grip"]'), input: !!document.querySelector('${INPUT}') })`))
        check('★ 볼 수만 있는 사람 — 표는 서고 새 행 · 열 더하기 · 손잡이가 없고 칸이 열리지 않는다', seenByMate && view.rows === 2 && !view.add && !view.column && !view.grip && !view.input, JSON.stringify({ seenByMate, view }))
        await evaluate(`document.querySelector('${BOX(linked.id)}')?.scrollIntoView({ block: 'center' })`)
        const refused = await waitFor(`['ready', 'failed', 'error'].includes(document.querySelector('${BOX(linked.id)}')?.dataset.state) && !document.querySelector('${BOX(linked.id)}').textContent.includes('불러오는 중')`, 8000)
        const hidden = await evaluate(`document.querySelector('.blk-editor').textContent`)
        check('★ 원본을 못 보는 연결 — 표가 서지 않고 원본의 행 · 열이 새지 않는다(그릇의 이름은 그릇의 것이다 — L-1)',
          refused && !(await evaluate(`!!document.querySelector('[data-block-id="${linked.id}"] [data-testid="db-table"]')`)) && !hidden.includes('숨긴 행') && !hidden.includes('숨긴 열'),
          JSON.stringify({ refused, state: await evaluate(`document.querySelector('${BOX(linked.id)}')?.dataset.state ?? null`), text: await textOf(BOX(linked.id)) }))
      } finally {
        await browseAs(session)
      }
      for (const page of [many, fall]) await api('POST', `/pages/${page}/trash`, {})
      await api('POST', `/pages/${secret.id}/trash`, {})
    } finally {
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: watch })
      await api('POST', `/pages/${host}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
