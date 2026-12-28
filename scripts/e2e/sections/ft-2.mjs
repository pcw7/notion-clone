import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    api, authed, BASE, block, check, clickSelector, evaluate, key, openTab, saveBody, sectionIf, sectionThrew, send, textRun, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('행 피크 가운데 보기의 포커스 (FT-2 · F-12)')) { try {
    // 정본 [보강 FT-1] 의 나머지. 가운데 보기는 모달이다 — 열면 포커스가 상자 안 · Tab 이 끝에서 처음으로 · Shift+Tab 이 처음에서 끝으로 · 본문 편집기의
    // 글머리 목록 Tab 은 들여쓰기(가두기가 가로채지 않는다) · Esc 로 닫으면 연 요소로 돌아간다. 옆 보기는 비모달 — Tab 으로 상자 밖에 나갈 수 있다.
    const stamp = Date.now().toString(36)
    const db = (await api('POST', '/databases', { name: `피크 포커스 ${stamp}` })).body.database
    try {
      const viewId = db.defaultViewId
      const titleId = (await api('GET', `/views/${viewId}`)).body?.view?.columns?.find((c) => c.type === 'title')?.propertyId
      const mkRow = async (title) => (await api('POST', `/views/${viewId}/rows`, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }] })).body?.row
      const rowA = await mkRow(`포커스 행 ${stamp}`)
      await mkRow(`포커스 둘째 ${stamp}`)
      const b1 = randomUUID()
      const b2 = randomUUID()
      await saveBody(rowA.id, { blocks: [block(b1, 'bulleted_list_item', '첫째 항목'), block(b2, 'bulleted_list_item', '둘째 항목')] })
      await api('PATCH', `/views/${viewId}`, { openPagesIn: 'center_peek' })
      const DB_PATH = `/w/${workspaceId}/db/${db.id}`
      const PEEK = '[data-testid="row-peek"]'
      const OPENER = `tr[data-row-id="${rowA.id}"] [data-testid="db-row-open"]`
      const tabKey = async (shift) => {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 })
      }
      const ITEMS = `[...document.querySelector('${PEEK}').querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]):not([disabled]), [contenteditable="true"]')].filter((el) => !el.hidden && el.getClientRects().length > 0)`
      const insidePeek = () => evaluate(`document.querySelector('${PEEK}')?.contains(document.activeElement) === true`)
      const open = async () => {
        await waitHydrated(OPENER, 15000)
        for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('${PEEK}')`)); i += 1) {
          await clickSelector(OPENER)
          await waitFor(`!!document.querySelector('${PEEK}')`, 2000)
        }
        return waitFor(`!!document.querySelector('${PEEK} .blk-editor [data-block-id="${b2}"]')`, 15000)
      }

      // ① 가운데 보기를 열면 — 포커스가 상자 안(상자 자체 · 편집기에 커서를 넣지 않는다) · aria-modal
      await send('Page.navigate', { url: `${BASE}${DB_PATH}` })
      const opened = await open()
      await waitFor(`document.querySelector('${PEEK}')?.contains(document.activeElement) === true`, 5000)
      const first = await evaluate(`(document.activeElement === document.querySelector('${PEEK}')) + '|' + document.activeElement?.isContentEditable + '|' + document.querySelector('${PEEK}')?.getAttribute('aria-modal') + '|' + document.querySelector('${PEEK}')?.dataset.mode`)
      check('★ 가운데 보기를 열면 — 포커스가 상자 안(상자 자체 · 편집기가 아니다) · aria-modal="true"', opened && first === 'true|false|true|center', String(first))

      // ② 마지막 항목에서 Tab → 첫 항목 · 첫 항목에서 Shift+Tab → 마지막 항목
      // 마지막 항목이 본문 편집기여도 — 편집기가 쓰지 않은 Tab(첫 글머리는 들여쓸 앞 형제가 없다)은 가두기가 감는다
      await evaluate(`${ITEMS}.at(-1).focus(); true`)
      await tabKey(false)
      const wrapFwd = await evaluate(`document.activeElement === ${ITEMS}[0]`)
      await tabKey(true)
      const wrapBack = await evaluate(`document.activeElement === ${ITEMS}.at(-1)`)
      check('★ 마지막 항목에서 Tab → 첫 항목 · 첫 항목에서 Shift+Tab → 마지막 항목', wrapFwd && wrapBack,
        JSON.stringify({ wrapFwd, wrapBack, count: await evaluate(`${ITEMS}.length`), active: await evaluate(`document.activeElement?.outerHTML?.slice(0, 80)`) }))

      // ③ Tab 을 (정지점 + 2)번씩 눌러도 포커스가 상자 밖으로 나가지 않는다
      const n = (await evaluate(`${ITEMS}.length`)) + 2
      const escaped = []
      for (const shift of [false, true]) {
        for (let i = 0; i < n; i += 1) {
          await tabKey(shift)
          if (!(await insidePeek())) escaped.push(`${shift ? 'S+' : ''}Tab#${i + 1}`)
        }
      }
      check('★ 가운데 보기 — Tab · Shift+Tab 을 (정지점 + 2)번씩 눌러도 상자 밖으로 나가지 않는다', n >= 5 && escaped.length === 0, JSON.stringify({ n, escaped }))

      // ④ Esc 로 닫으면 연 요소(행의 "열기")로 돌아간다
      await evaluate(`document.querySelector('${PEEK}').focus(); true`)
      await key('Escape')
      const closed = await waitFor(`!document.querySelector('${PEEK}') && !new URLSearchParams(location.search).has('peek')`, 8000)
      // 표는 눌린 칸(제목 칸 — "열기" 를 품은 gridcell)에 먼저 포커스를 둔다 — 연 요소는 그 칸이거나 "열기" 자신이다
      const back = await waitFor(`(() => { const a = document.activeElement; const o = document.querySelector('${OPENER}'); return !!a && !!o && (a === o || a === o.closest('[role="gridcell"]')) })()`, 3000)
      check('★ Esc 로 닫으면 포커스가 연 요소(행의 "열기" 또는 그것을 품은 제목 칸)로 돌아온다 — 몸(body)이 아니다', closed && back, String(await evaluate(`document.activeElement?.outerHTML?.slice(0, 100)`)))

      // ⑤ 본문 편집기의 글머리 목록에서 Tab 은 들여쓰기다 — 가두기가 가로채지 않는다
      const reopened = await open()
      await clickSelector(`${PEEK} .blk-editor [data-block-id="${b2}"]`)
      await waitFor(`document.querySelector('${PEEK} .blk-editor')?.contains(document.activeElement) === true`, 3000)
      await tabKey(false)
      const indented = await waitFor(`!!document.querySelector('${PEEK} [data-block-id="${b1}"] [data-block-id="${b2}"]')`, 5000)
      check('★ 본문 편집기의 글머리 목록에서 Tab 은 들여쓰기다(가두기가 가로채지 않는다) · 포커스는 편집기에 남는다',
        reopened && indented && (await insidePeek()) && (await evaluate(`document.querySelector('${PEEK} .blk-editor')?.contains(document.activeElement) === true`)),
        String(await evaluate(`document.querySelector('${PEEK} .blk-editor')?.innerText?.slice(0, 80)`)))

      // ⑥ 이전 · 다음 행으로 옮겨도 가두기가 이어진다
      await evaluate(`document.querySelector('${PEEK}').focus(); true`)
      for (let i = 0; i < 8 && !(await evaluate(`new URLSearchParams(location.search).get('peek') !== ${JSON.stringify(rowA.id)}`)); i += 1) {
        await clickSelector(`${PEEK} a[data-testid="peek-next"]`)
        await waitFor(`new URLSearchParams(location.search).get('peek') !== ${JSON.stringify(rowA.id)}`, 3000)
      }
      await waitFor(`!!document.querySelector('${PEEK} [data-testid="row-title"]')`, 10000)
      await evaluate(`${ITEMS}.at(-1).focus(); true`)
      await tabKey(false)
      const keptTrap = await waitFor(`document.activeElement === ${ITEMS}[0]`, 3000)
      check('이전 · 다음 행으로 옮겨도 가두기가 이어진다 — 마지막 항목에서 Tab → 첫 항목', keptTrap && (await insidePeek()),
        String(await evaluate(`location.search + ' ' + document.activeElement?.outerHTML?.slice(0, 80)`)))

      // ⑦ 옆 보기는 가두지 않는다 — Tab 으로 상자 밖에 나갈 수 있다 · aria-modal 이 없다
      await api('PATCH', `/views/${viewId}`, { openPagesIn: 'side_peek' })
      await send('Page.navigate', { url: `${BASE}${DB_PATH}?peek=${rowA.id}` })
      await waitFor(`document.querySelector('${PEEK}')?.dataset.mode === 'side' && !!document.querySelector('${PEEK} [data-testid="peek-close"]')`, 15000)
      await waitHydrated(`${PEEK} [data-testid="peek-close"]`, 15000)
      await waitFor(`!!document.querySelector('${PEEK} .blk-editor [data-block-id="${b2}"]')`, 15000)
      await evaluate(`${ITEMS}.at(-1).focus(); true`)
      await tabKey(false)
      const left = await waitFor(`document.querySelector('${PEEK}')?.contains(document.activeElement) === false`, 3000)
      check('★ 옆 보기는 가두지 않는다 — 마지막 항목에서 Tab 이 상자 밖으로 나간다 · aria-modal 이 없다',
        left && (await evaluate(`document.querySelector('${PEEK}')?.hasAttribute('aria-modal')`)) === false,
        String(await evaluate(`document.activeElement?.outerHTML?.slice(0, 80)`)))
      // 마지막 Tab 은 문서 밖(브라우저)으로 나갔다 — 그대로 두면 다음에 탭이 열리는 순간 Chrome 이 이 탭의 첫 단추로 포커스를 돌려놓아, 뒤 절의 치던
      // 칸이 닫힌다(IB-1b 에서 겪었다). 여기서 빈 탭을 한 번 여닫아 치른다
      await (await openTab('about:blank')).close()
    } finally {
      await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${db.id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
