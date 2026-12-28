import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, clickSelector, evaluate, inlineHeaders, key, line, move, readBody, saveBody, sectionIf, sectionThrew, send,
    textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('표를 데이터베이스로 (TD-1 · F-01-18)')) { try {
    // `/표` 로 만든 표에 글을 치고 머리 줄을 켠 뒤, 블록 메뉴의 '표' → '데이터베이스로 바꾸기'. 서버가 같은 본문 편집에서 표 자리에 인라인
    // 데이터베이스를 세우고 표를 뺀다 — 표 자리에 데이터베이스 · 머리 글이 열 이름 · 머리 아래 행이 행. 새로고침 뒤에도 남는다.
    // 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const tPage = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, {
      method: 'POST', headers: authed, body: JSON.stringify({ title: `표를 데이터베이스로 ${stamp}` }),
    })).json()).page.id
    const ids = { above: randomUUID(), line: randomUUID(), below: randomUUID() }
    const para = (id, text) => ({ id, type: 'paragraph', title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    await saveBody(tPage, { blocks: [para(ids.above, '표 위'), para(ids.line, ''), para(ids.below, '표 아래')] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${tPage}` })
    await waitFor(`!!document.querySelector('[data-block-id="${ids.below}"] p') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
    let focused = false
    for (let i = 0; i < 20 && !focused; i += 1) {
      await clickSelector(`[data-block-id="${ids.line}"] p`)
      focused = await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${ids.line}"]')?.contains(window.getSelection()?.anchorNode ?? null)`, 500)
    }
    check('전제 — 빈 줄에 캐럿이 섰다', focused)
    await typeText('/')
    await typeText('표')
    await waitFor(`!!document.querySelector('[role="listbox"][aria-label="블록 삽입"]')`, 3000)
    await key('Enter')
    check('전제 — /표 로 3열 × 2행의 표', await waitFor(`document.querySelectorAll('[data-block-id="${ids.line}"] .blk-table td').length === 6`, 5000))
    for (const [i, text] of ['이름', '분류', '메모', '사과', '과일', '빨강'].entries()) {
      await typeText(text)
      if (i < 5) await key('Tab')
    }

    // 블록 메뉴 → '표' → 항목 — 메뉴를 여는 첫 클릭은 하이드레이션 전이면 버려진다(메뉴가 설 때까지 3번까지 다시 누른다)
    const openTableSubmenu = async () => {
      for (let i = 0; i < 3; i += 1) {
        const tableLine = await line(ids.line)
        await move(tableLine.x + 30, tableLine.y + 10)
        await waitFor(`(() => { const gr = document.querySelector('.blk-gutter-grip')?.getBoundingClientRect(); return !!gr && Math.abs(gr.y - ${tableLine.y}) < 12 })()`, 3000)
        await clickSelector('.blk-gutter-grip')
        if (await waitFor(`!!document.querySelector('[role="menu"][aria-label="블록 메뉴"]')`, 1500)) break
      }
      const item = await evaluate(`(() => {
          const el = [...document.querySelectorAll('[role="menu"][aria-label="블록 메뉴"] > .blk-menu-row > [role="menuitem"]')].find((b) => b.textContent.trim().startsWith('표'))
          if (!el) return null
          const b = el.getBoundingClientRect()
          return { x: b.x + b.width / 2, y: b.y + b.height / 2, disabled: el.getAttribute('aria-disabled') }
        })()`)
      if (item === null || item.disabled !== 'false') return false
      await click(item.x, item.y)
      return waitFor(`!!document.querySelector('[role="menu"][aria-label="표"]')`, 3000)
    }
    const clickSubmenuItem = async (text) => {
      const r = await evaluate(`(() => {
          const el = [...document.querySelectorAll('[role="menu"][aria-label="표"] [role^="menuitem"]')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))
          if (!el) return null
          const b = el.getBoundingClientRect()
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
        })()`)
      if (r) await click(r.x, r.y)
      return r !== null
    }

    check('전제 — 블록 메뉴의 \'표\' 하위 메뉴가 열린다', await openTableSubmenu())
    check('\'머리 줄\' 을 켠다', await clickSubmenuItem('머리 줄'))
    check('전제 — 머리 줄 표시', await waitFor(`document.querySelector('[data-block-id="${ids.line}"] .blk-table')?.getAttribute('data-column-header') === 'true'`, 3000))

    check('★ \'표\' 하위 메뉴에 \'데이터베이스로 바꾸기\' · 옆에 설명 한 줄', await openTableSubmenu() && (await evaluate(`(() => {
        const el = [...document.querySelectorAll('[role="menu"][aria-label="표"] [role^="menuitem"]')].find((b) => b.textContent.trim().startsWith('데이터베이스로 바꾸기'))
        return !!el && el.textContent.includes('표 내용으로 새 데이터베이스를 만듭니다')
      })()`)))
    check('\'데이터베이스로 바꾸기\' 를 누른다', await clickSubmenuItem('데이터베이스로 바꾸기'))

    const PREVIEW = '.blk-editor .blk-database-preview'
    const converted = await waitFor(`!document.querySelector('[data-block-id="${ids.line}"]') && !!document.querySelector('${PREVIEW}[data-state="ready"]')`, 20000)
    const seen = () => evaluate(`JSON.stringify({
        tables: document.querySelectorAll('.blk-editor .blk-table').length,
        dbs: document.querySelectorAll('.blk-editor .blk-database-ref').length,
        headers: ${inlineHeaders(PREVIEW)},
        rows: [...document.querySelectorAll('${PREVIEW} tbody tr')].map((e) => [...e.querySelectorAll('td[data-property-id]')].map((c) => c.textContent.trim())),
        order: [...document.querySelectorAll('.blk-editor [data-block-id]')].filter((e) => e.parentElement?.closest('[data-block-id]') === null).map((e) => e.querySelector('.blk-database-ref') ? 'db' : (e.textContent ?? '').trim()).join('|'),
      })`)
    const first = JSON.parse(await seen())
    check('★ 표 자리에 데이터베이스가 선다 — 표는 없고 · 앞뒤 글은 그대로', converted && first.tables === 0 && first.dbs === 1 && first.order === '표 위|db|표 아래', JSON.stringify(first))
    check('★ 머리 글이 열 이름 · 머리 아래가 행', first.headers.join(',') === '이름,분류,메모' && first.rows.length === 1 && first.rows[0].join(',') === '사과,과일,빨강', JSON.stringify(first))

    // 서버 — 본문에 표가 없고 데이터베이스 참조가 있다
    const body = (await readBody(tPage)).doc.blocks
    check('★ 서버 — 본문은 [문단 · 데이터베이스 · 문단](표 블록 없음)', body.map((b) => b.type).join(',') === 'paragraph,database,paragraph', body.map((b) => b.type).join(','))

    // 새로고침 뒤에도 남는다
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${tPage}` })
    await waitFor(`document.querySelector('${PREVIEW}')?.dataset.state === 'ready'`, 15000)
    const again = JSON.parse(await seen())
    check('★ 새로고침 뒤에도 — 데이터베이스 · 열 이름 · 행이 남고 표는 없다',
      again.tables === 0 && again.dbs === 1 && again.headers.join(',') === '이름,분류,메모' && again.rows.length === 1 && again.rows[0].join(',') === '사과,과일,빨강', JSON.stringify(again))
    await sleep(500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
