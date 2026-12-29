import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, apiUrl, authed, BASE, block, browseAs, check, click, clickOn, clickSelector, createUser, ctx, evaluate, joinAs, json, key, MOD,
    move, pausedCount, pickRelationTarget, press, readBody, rect, release, releasePaused, ROOT, same, savePageBody, searchRelationTarget,
    section, sectionIf, sectionThrew, send, session, setSelect, src, textRun, titlePropertyOf, typeText, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('데이터베이스 표 (W8-b · F-04-14 · F-03-16)')) { try {
  // 이 절이 헤드리스로는 볼 수 없는 것을 본다: 포커스가 칸을 따라 움직이는가 ·
  // 편집기가 쓴 Enter 가 표의 규칙을 한 번 더 타지 않는가 · 표 끝의 Tab 이 표 밖으로
  // 나가는가. 규칙 자체는 `grid-nav.test.ts` · `cell-format.test.ts` 가 본다.
    const poll = async (fn, tries = 50) => {
      for (let i = 0; i < tries; i += 1) {
        if (await fn()) return true
        await sleep(100)
      }
      return false
    }
    /**
     * 팝오버가 조상 스크롤 상자에 잘리지 않는가.
     *
     * 한 축이 `auto` 인 상자는 다른 축의 `visible` 도 `auto` 로 계산된다(CSS 규칙).
     * 그래서 표를 가로 스크롤 상자로 감싸면 칸 안의 절대 위치 팝오버가 **세로로 잘리고**
     * 상자 안에 스크롤이 생긴다. 키보드와 `scrollIntoView` 로만 조작하는 검사는 이것을
     * 보지 못한다 — 좌표로 본다.
     */
    const unclipped = (selector) => evaluate(`(() => {
        const pop = document.querySelector(${JSON.stringify(selector)})
        if (!pop) return { ok: false, detail: '팝오버가 없다' }
        for (let box = pop.parentElement; box && box !== document.body; box = box.parentElement) {
          if (!/(auto|scroll|hidden)/.test(getComputedStyle(box).overflowY)) continue
          const p = pop.getBoundingClientRect()
          const b = box.getBoundingClientRect()
          return { ok: p.bottom <= b.bottom + 1, detail: box.className + ' · 팝오버 아래 ' + Math.round(p.bottom) + ' / 상자 아래 ' + Math.round(b.bottom) }
        }
        return { ok: true, detail: '자르는 조상이 없다' }
      })()`)
    const activeCell = () => evaluate(`document.activeElement?.dataset?.cell ?? null`)
    const editingCell = () => evaluate(`document.querySelector('td[data-editing]')?.dataset.cell ?? null`)
    const rowCount = () => evaluate(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length`)

    // ── 사이드바에서 만든다 ──
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
    await waitFor(`!!document.querySelector('nav[aria-label="페이지 트리"]')`, 15000)
    const newDbBox = () => evaluate(`(() => {
        const b = [...document.querySelectorAll('nav[aria-label="페이지 트리"] button')]
          .find((e) => e.textContent.includes('새 데이터베이스'))
        if (!b) return null
        b.scrollIntoView({ block: 'center' })
        const r = b.getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      })()`)
    check('사이드바에 "+ 새 데이터베이스" 가 있다', (await newDbBox()) !== null)
    // 하이드레이션 전의 클릭은 아무 일이 없고, 하이드레이션 뒤 사이드바의 펼침 상태가 돌아오며 줄이 움직인다(§6 — 앞 절들이 사이드바를
    // 길게 만든 전체 판에서 그 사이의 클릭이 팀 공간 링크에 떨어졌다). 누를 때마다 단추를 다시 재고, 표가 열릴 때까지 다시 누른다.
    // 주소가 /db/ 로 바뀌면 멈춘다(두 번 만들지 않게).
    // 홈이 앞 절의 표로 이어졌으면 이미 /db/ 다 — **시작한 주소와 다른** 표가 열려야 새로 만든 것이다(HT-1 — 남의 표 이름 뒤에 이어 쳤다).
    const startedAt = await evaluate('location.pathname')
    const newDbOpen = `/\\/db\\/[0-9a-f-]{36}$/.test(location.pathname) && location.pathname !== ${JSON.stringify(startedAt)}`
    for (let i = 0; i < 6 && !(await evaluate(newDbOpen)); i += 1) {
      const box = await newDbBox()
      if (box === null) break
      await click(box.x, box.y)
      await waitFor(newDbOpen, 5000)
    }
    check('★ 누르면 풀페이지 데이터베이스 화면이 열린다',
      await waitFor(`${newDbOpen} && !!document.querySelector('[data-testid="db-table"]')`, 15000),
      await evaluate('location.pathname'))
    const databaseId = (await evaluate('location.pathname')).split('/').pop()
    check('★ 사이드바에 표가 서고 지금 연 줄로 강조된다 — /db/ 경로를 읽는다',
      await waitFor(`!!document.querySelector('nav[aria-label="페이지 트리"] a[href$="/db/${databaseId}"][aria-current="page"]')`, 10000))
    check('빈 표는 비어 있다고 말하고, 머리와 "+ 새로 만들기" 는 남는다',
      await evaluate(`!!document.querySelector('[data-testid="db-empty"]') && !!document.querySelector('[data-testid="db-add-row"]')
          && document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]').length === 1`))

    // ── 이름 ──
    const dbName = `할 일 ${Date.now()}`
    await clickOn('[aria-label="데이터베이스 이름"]')
    await typeText(dbName)
    await key('Enter')
    check('★ 표 이름을 바꾸면 사이드바의 이름도 바뀐다',
      await waitFor(`document.querySelector('nav[aria-label="페이지 트리"] a[href$="/db/${databaseId}"]')?.textContent.includes(${JSON.stringify(dbName)})`, 10000))

    const viewId = await evaluate(`new URL(document.querySelector('nav[aria-label="뷰"] a').href).searchParams.get('v')`)
    const rowsApi = async () => (await fetch(`${BASE}/api/workspaces/${workspaceId}/views/${viewId}/rows`, { headers: authed })).json()
    const cellOf = async (rowIndex, propertyId) => ((await rowsApi()).rows[rowIndex]?.properties ?? {})[propertyId]

    // ── 속성 ──
    let formChecked = false
    const addColumn = async (name, type) => {
      await clickOn('[data-testid="db-add-column"]')
      await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
      if (!formChecked) {
        // 행이 0개인 표 — 폼이 표보다 훨씬 길다. 잘림이 가장 잘 드러나는 순간이다.
        formChecked = true
        const clip = await unclipped('[data-testid="db-add-column-form"]')
        check('★ 속성 추가 폼이 표 상자에 잘리지 않는다', clip.ok, clip.detail)
      }
      await typeText(name)
      await evaluate(`(() => {
          const s = document.querySelector('select[aria-label="속성 유형"]')
          s.value = ${JSON.stringify(type)}
          s.dispatchEvent(new Event('change', { bubbles: true }))
        })()`)
      // 사람이 누르는 버튼으로 제출한다 — 키 이벤트 흉내에 기대지 않는다.
      await clickOn('[data-testid="db-add-column-form"] button[type="submit"]')
      await waitFor(`!document.querySelector('[data-testid="db-add-column-form"]')`, 8000)
    }
    await addColumn('수량', 'number')
    await addColumn('상태', 'select')
    await addColumn('완료', 'checkbox')
    // 머리는 서버가 답한 뒤에 붙는다 — 한 번만 세면 부하에서 셋을 읽는다(#253 의 전체 판). 넷이 될 때까지 기다린다
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]').length === 4`, 8000)
    const propIds = await evaluate(`[...document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]')].map((th) => th.dataset.propertyId)`)
    check('★ 속성을 더하면 머리에 붙는다 — 제목 · 수량 · 상태 · 완료', propIds.length === 4, JSON.stringify(propIds))
    const [, numberProp, selectProp, checkProp] = propIds

    // ── 행 추가 → 제목 편집 → Tab ──
    await clickOn('[data-testid="db-add-row"]')
    check('★ "+ 새로 만들기" 는 새 행의 제목 칸을 편집 상태로 연다',
      await waitFor(`document.querySelector('td[data-editing]')?.dataset.cell === '0:0'
          && document.activeElement?.matches('[data-testid="db-cell-input"]')`, 8000),
      String(await editingCell()))
    const title1 = `첫 행 ${Date.now()}`
    await typeText(title1)
    await key('Tab')
    check('★ 편집 중 Tab 은 저장하고 오른쪽 칸으로 — 포커스가 그 칸에 있다',
      await waitFor(`document.activeElement?.dataset?.cell === '0:1'`, 3000), String(await activeCell()))
    check('제목이 서버에 저장된다', await poll(async () => (await rowsApi()).rows[0]?.title === title1))

    // ── 틀린 값 · 취소 ──
    // 저장을 기다리는 동안 다시 그리기가 칸의 포커스를 옮길 수 있다 — 남아 있지 않으면 그 칸을 눌러 고른다(10n-27 의 전체 판에서 Enter 가
    // 편집을 시작하지 못해 뒤의 둘까지 떨어졌다 · 홀로 3/3)
    if (!(await waitFor(`document.activeElement?.dataset?.cell === '0:1'`, 1000))) await clickOn('td[data-cell="0:1"]')
    await key('Enter')
    check('선택 칸의 Enter 는 편집을 시작한다',
      await waitFor(`document.querySelector('td[data-editing]')?.dataset.cell === '0:1'`, 3000))
    await typeText('abc')
    await key('Enter')
    check('★ 숫자가 아니면 저장하지 않고 편집에 머문다 — 이유를 말한다',
      (await waitFor(`!!document.querySelector('[data-testid="db-error"]')`, 3000)) && (await editingCell()) === '0:1',
      String(await editingCell()))
    await key('Escape')
    check('★ Esc 는 버리고 같은 칸을 선택한 채로 남는다',
      await waitFor(`!document.querySelector('td[data-editing]') && document.activeElement?.dataset?.cell === '0:1'`, 3000),
      String(await activeCell()))
    check('버린 값은 서버에 가지 않았다', (await cellOf(0, numberProp)) === undefined, JSON.stringify(await cellOf(0, numberProp)))

    // ── 둘째 행 — 아래 칸이 있어야 "아래로 간다/안 간다"를 구분할 수 있다 ──
    await clickOn('[data-testid="db-add-row"]')
    // 편집 표시(`data-editing`)만 보고 치면 입력칸이 포커스를 받기 전의 글이 사라진다 — 뒤의 정렬 · 필터 절이 "둘째 행" 을 찾다 떨어졌다(CE-1)
    await waitFor(`document.querySelector('td[data-editing]')?.dataset.cell === '1:0'
        && !!document.activeElement?.closest('td[data-editing]') && document.activeElement.matches('input, textarea')`, 8000)
    const title2 = `둘째 행 ${Date.now()}`
    await typeText(title2)
    await key('Enter')
    check('둘째 행의 제목이 서버에 저장된다', await poll(async () => (await rowsApi()).rows.some((r) => r.title === title2)),
      JSON.stringify((await rowsApi()).rows.map((r) => r.title)))
    check('마지막 줄의 Enter 는 저장하고 제자리에 머문다 — 행을 몰래 만들지 않는다',
      (await waitFor(`document.activeElement?.dataset?.cell === '1:0'`, 3000)) && (await rowCount()) === 2,
      `${await activeCell()} · ${await rowCount()}행`)

    // ── 편집 중 Enter 는 저장하고 아래 칸 ──
    await key('ArrowUp')
    await key('ArrowRight')
    check('화살표로 선택이 움직인다', await waitFor(`document.activeElement?.dataset?.cell === '0:1'`, 3000), String(await activeCell()))
    await key('Enter')
    await waitFor(`!!document.querySelector('td[data-editing]')`, 3000)
    await typeText('42')
    await key('Enter')
    check('★ 편집 중 Enter 는 저장하고 아래 칸을 선택한다 (F-03-16)',
      await waitFor(`document.activeElement?.dataset?.cell === '1:1'`, 3000), String(await activeCell()))
    check('숫자가 서버에 저장된다', await poll(async () => (await cellOf(0, numberProp))?.number === 42),
      JSON.stringify(await cellOf(0, numberProp)))

    // ── select ──
    await key('ArrowUp')
    await key('ArrowRight')
    await key('Enter')
    check('select 칸은 옵션 편집기를 열고 검색칸에 포커스를 둔다',
      await waitFor(`document.activeElement?.matches('[data-testid="db-select-input"]')`, 3000))
    {
      const clip = await unclipped('[data-testid="db-select-editor"]')
      check('★ 옵션 편집기가 표 상자에 잘리지 않는다 — 가로 스크롤 상자가 세로로도 자른다', clip.ok, clip.detail)
    }
    await typeText('진행 중')
    check('없는 이름이면 "만들기" 가 보인다', await waitFor(`!!document.querySelector('[data-testid="db-create-option"]')`, 3000))
    await key('Enter')
    // 만들기는 비동기다(옵션 POST 뒤에 칸에 넣는다). 그래서 이 검사는 표가 같은 Enter 를
    // 한 번 더 처리하는지를 **가리지 못한다** — 반사실로 확인했다: 표의 defaultPrevented
    // 가드를 빼도 통과한다. 선택이 잠깐 아래 칸으로 갔다가 요청이 끝난 뒤 되돌아온다.
    // 그 가드는 아래의 "기존 옵션 고르기"(동기 경로)가 본다.
    check('옵션을 만들면 편집기가 닫히고 그 칸이 선택된 채로 남는다',
      await waitFor(`!document.querySelector('[data-testid="db-select-editor"]') && document.activeElement?.dataset?.cell === '0:2'`, 8000),
      String(await activeCell()))
    check('★ 만든 옵션이 칸에 칩으로 들어간다',
      await waitFor(`document.querySelector('td[data-cell="0:2"] [data-testid="db-option-chip"]')?.textContent === '진행 중'`, 5000))
    check('서버의 칸은 옵션 id 를 담고, 그 id 의 이름이 컬럼에 실린다',
      await poll(async () => {
        const body = await rowsApi()
        const id = body.rows[0]?.properties?.[selectProp]?.select?.id
        return !!id && body.columns.find((c) => c.propertyId === selectProp)?.options.find((o) => o.id === id)?.name === '진행 중'
      }))

    // 기존 옵션을 Enter 로 고른다 — 고르는 순간 칸이 "선택" 상태가 되므로, 같은 Enter 가
    // 표에 닿으면 "선택 칸의 Enter = 편집 시작"이 되어 **편집기가 다시 열린다.**
    await key('ArrowDown')
    await key('Enter')
    await waitFor(`document.activeElement?.matches('[data-testid="db-select-input"]')`, 3000)
    await typeText('진행')
    await waitFor(`!!document.querySelector('[data-testid="db-option"][aria-selected="true"]')`, 3000)
    await key('Enter')
    check('★ 기존 옵션을 고르는 Enter 가 표의 규칙을 한 번 더 타지 않는다 — 편집기가 다시 열리지 않는다',
      await waitFor(`!document.querySelector('[data-testid="db-select-editor"]') && document.activeElement?.dataset?.cell === '1:2'
          && document.querySelector('td[data-cell="1:2"] [data-testid="db-option-chip"]')?.textContent === '진행 중'`, 5000),
      `선택 ${await activeCell()} · 편집기 ${await evaluate(`!!document.querySelector('[data-testid="db-select-editor"]')`)}`)
    // 편집기가 다시 열렸을 때(= 위 검사가 실패한 경우)만 닫는다. 선택 상태에서 Esc 를
    // 누르면 선택이 풀려 뒤의 검사가 연쇄로 실패하고, 무엇이 깨졌는지 가려진다.
    if (await evaluate(`!!document.querySelector('[data-testid="db-select-editor"]')`)) await key('Escape')
    await key('ArrowUp')

    // ── checkbox ──
    await key('ArrowRight')
    await key('Enter')
    check('★ 체크박스 칸의 Enter 는 토글이다 — 편집칸을 열지 않는다',
      await waitFor(`document.querySelector('td[data-cell="0:3"] [role="img"]')?.getAttribute('aria-label') === '체크됨'
          && !document.querySelector('td[data-editing]')`, 3000))
    check('체크가 서버에 저장된다', await poll(async () => (await cellOf(0, checkProp))?.checkbox === true))

    // ── 비우기 ──
    await key('ArrowLeft')
    await key('ArrowLeft')
    await key('Delete')
    check('Delete 는 선택한 칸을 비운다', await poll(async () => (await cellOf(0, numberProp))?.number === null),
      JSON.stringify(await cellOf(0, numberProp)))

    // ── 포커스가 진짜 칸에 있다 ──
    await key('k', MOD)
    await waitFor(`!!document.querySelector('[data-testid="search-overlay"]')`, 5000)
    await key('Escape')
    check('검색을 열었다 닫으면 포커스가 그 칸으로 돌아온다 — 칸이 실제 포커스를 갖고 있다 (roving tabindex)',
      await waitFor(`!document.querySelector('[data-testid="search-overlay"]') && document.activeElement?.dataset?.cell === '0:1'`, 3000),
      String(await activeCell()))

    // ── 표 끝의 Tab ──
    await key('ArrowDown')
    await key('ArrowRight')
    await key('ArrowRight')
    check('마지막 칸을 선택했다', await waitFor(`document.activeElement?.dataset?.cell === '1:3'`, 3000), String(await activeCell()))
    await key('Tab')
    // "표 밖"은 칸의 격자(`tbody`) 밖이다 — 그 다음 자리는 표 아래의 집계 줄(`tfoot` 의 "계산" · 2d-2)일 수 있고, 그것도 갇힘이 아니다.
    check('★ 표 끝의 Tab 은 포커스를 칸의 격자 밖으로 보낸다 — 키보드 사용자를 가두지 않는다 (WCAG 2.1.2)',
      await waitFor(`!!document.activeElement && document.activeElement !== document.body
          && !document.querySelector('[data-testid="db-table"] tbody').contains(document.activeElement)`, 3000),
      await evaluate(`document.activeElement?.outerHTML?.slice(0, 100) ?? '(없음)'`))

    // ── 새로고침 ──
    await send('Page.reload')
    await waitFor(`!!document.querySelector('[data-testid="db-table"] tbody tr')`, 15000)
    check('★ 새로고침해도 값이 남는다 — 제목 · 옵션 칩 · 체크',
      await evaluate(`(() => {
          const row = document.querySelector('[data-testid="db-table"] tbody tr')
          return row?.querySelector('td[data-cell="0:0"]')?.textContent === ${JSON.stringify(title1)}
            && row?.querySelector('td[data-cell="0:2"] [data-testid="db-option-chip"]')?.textContent === '진행 중'
            && row?.querySelector('td[data-cell="0:3"] [role="img"]')?.getAttribute('aria-label') === '체크됨'
        })()`))
    check('★ 사이드바에는 행이 없다 — 표 한 줄만 선다',
      !(await evaluate(`document.querySelector('nav[aria-label="페이지 트리"]')?.textContent.includes(${JSON.stringify(title1)})`)))

    // ── 더 보기 (F-04-15) ──
    for (let i = 0; i < 55; i += 1) {
      await fetch(`${BASE}/api/workspaces/${workspaceId}/views/${viewId}/rows`, { method: 'POST', headers: authed, body: '{}' })
    }
    await send('Page.reload')
    await waitFor(`!!document.querySelector('[data-testid="db-load-more"]')`, 15000)
    check('★ 첫 화면은 50행이고 "더 보기" 가 있다 — 무한 스크롤이 아니다', (await rowCount()) === 50, `${await rowCount()}행`)
    // 다시 불러온 직후의 클릭은 React 가 붙기 전이면 사라진다(§6) — 행이 늘 때까지 다시 누른다(두 판 연속 흔들렸다 · 8a-1).
    let loadedMore = false
    for (let i = 0; i < 10 && !loadedMore; i += 1) {
      if (await evaluate(`!!document.querySelector('[data-testid="db-load-more"]')`)) await clickOn('[data-testid="db-load-more"]')
      loadedMore = await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 57
          && !document.querySelector('[data-testid="db-load-more"]')`, 1500)
    }
    check('★ "더 보기" 가 나머지를 이어 붙이고 사라진다 — 57행', loadedMore, `${await rowCount()}행`)
    check('이어 붙인 행에 같은 행이 두 번 없다',
      await evaluate(`(() => {
          const ids = [...document.querySelectorAll('[data-testid="db-table"] tbody tr')].map((tr) => tr.dataset.rowId)
          return new Set(ids).size === ids.length
        })()`))

    section('데이터베이스 필터 · 정렬 · 속성 (W8-b · F-04-09 · F-04-10 · F-04-12)')
    // 규칙(평평한 AND · 덜 찬 규칙 · 지워진 속성)은 `filter-draft.test.ts` 가 본다. 여기서는
    // 저장 → 서버 렌더 → 표 재마운트가 실제로 행 집합을 바꾸는지, 패널 초안이 그 과정을
    // 견디는지, 편집할 수 없는 필터를 건드리지 않는지를 본다.
    const titles = () => evaluate(`[...document.querySelectorAll('[data-testid="db-table"] tbody tr')]
        .map((tr) => tr.querySelector('td[data-cell$=":0"]')?.textContent ?? '')`)
    const chipTexts = (testId) => evaluate(`[...document.querySelectorAll('[data-testid="${testId}"]')].map((e) => e.textContent).join(' | ')`)

    // 정렬에 쓸 숫자 — 첫 행 5, 둘째 행 30. 나머지 55행은 빈 칸이다.
    const firstPage = (await rowsApi()).rows
    for (const [title, n] of [[title1, 5], [title2, 30]]) {
      const id = firstPage.find((r) => r.title === title)?.id
      await fetch(`${BASE}/api/workspaces/${workspaceId}/rows/${id}`, {
        method: 'PATCH', headers: authed,
        body: JSON.stringify({ cells: [{ propertyId: numberProp, value: { type: 'number', number: n } }] }),
      })
    }
    await send('Page.reload')
    await waitFor(`!!document.querySelector('[data-testid="db-table"] tbody tr')`, 15000)

    // ── 머리 메뉴 ──
    await waitHydrated(`th[data-property-id="${propIds[0]}"] [data-testid="db-column-menu"]`) // 서버가 그린 단추 — React 가 붙기 전의 클릭은 버려진다(10n-11)
    await clickOn(`th[data-property-id="${propIds[0]}"] [data-testid="db-column-menu"]`)
    check('제목 속성의 머리 메뉴에는 숨기기 · 삭제가 없다',
      await waitFor(`!!document.querySelector('[data-testid="db-column-menu-panel"]')
          && !document.querySelector('[data-testid="db-column-hide"]') && !document.querySelector('[data-testid="db-column-delete"]')`, 3000))
    await clickOn(`th[data-property-id="${propIds[0]}"] [data-testid="db-column-menu"]`)

    await clickOn(`th[data-property-id="${selectProp}"] [data-testid="db-column-menu"]`)
    check('★ select 머리 메뉴에 정렬이 선다 — 옵션 id 가 아니라 옵션의 순서로 정렬한다(10n-46 · 전에는 없었다)',
      await waitFor(`!!document.querySelector('[data-testid="db-column-menu-panel"]') && !!document.querySelector('[data-testid="db-column-sort-asc"]')`, 3000))
    await clickOn(`th[data-property-id="${selectProp}"] [data-testid="db-column-menu"]`)

    await clickOn(`th[data-property-id="${numberProp}"] [data-testid="db-column-menu"]`)
    await waitFor(`!!document.querySelector('[data-testid="db-column-menu-panel"]')`, 3000)
    {
      // HM-1 로 항목이 늘어 800px 창에서는 층 안에서 굴린다(`AnchoredLayer`) — 잘리는지는 그 층을 본다
      const clip = await unclipped('div:has(> [data-testid="db-column-menu-panel"])')
      check('★ 머리 메뉴가 잘리지 않는다 — th 에 overflow 를 걸지 않았다', clip.ok, clip.detail)
    }
    await clickOn('[data-testid="db-column-sort-desc"]')
    check('★ 머리 메뉴의 내림차순 — 큰 수가 위, 빈 칸은 맨 아래 (NULLS LAST)',
      await waitFor(`(() => {
          const t = [...document.querySelectorAll('[data-testid="db-table"] tbody tr')].map((tr) => tr.querySelector('td[data-cell$=":0"]')?.textContent)
          return t[0] === ${JSON.stringify(title2)} && t[1] === ${JSON.stringify(title1)}
        })()`, 10000),
      JSON.stringify((await titles()).slice(0, 3)))
    check('정렬 칩이 걸린 조건을 보여준다', await waitFor(`[...document.querySelectorAll('[data-testid="db-sort-chip"]')].some((e) => e.textContent.includes('↓'))`, 5000),
      await chipTexts('db-sort-chip'))

    // ── 필터 패널 ──
    await clickOn('[data-testid="db-filter-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-filter-panel"]')`, 3000)
    // 첫 규칙은 값을 넣지 않고 둔다(제목 · 포함 · 빈 값). 둘째 규칙을 저장한 뒤에도
    // 이 규칙이 남아 있어야 "서버 렌더가 초안을 덮지 않는다"가 검사된다 — 규칙이 하나뿐이면
    // 패널이 서버 값으로 다시 그려져도 똑같이 1개로 보여 가려내지 못한다.
    await clickOn('[data-testid="db-filter-add"]')
    await waitFor(`document.querySelectorAll('[data-testid="db-filter-rule"]').length === 1`, 3000)
    await clickOn('[data-testid="db-filter-add"]')
    await waitFor(`document.querySelectorAll('[data-testid="db-filter-rule"]').length === 2`, 3000)
    const second = '[data-testid="db-filter-rule"]:nth-child(2)'
    await setSelect(`${second} select[aria-label="필터 속성"]`, numberProp)
    await waitFor(`!!document.querySelector('${second} select[aria-label="필터 조건"] option[value="greater_than"]')`, 3000)
    check('★ 연산자는 카탈로그의 한국어 라벨이다 — 숫자 속성이면 "초과"가 있고 "포함"은 없다',
      await evaluate(`(() => {
          const labels = [...document.querySelectorAll('${second} select[aria-label="필터 조건"] option')].map((o) => o.textContent)
          return labels.includes('초과') && !labels.includes('포함')
        })()`))
    await setSelect(`${second} select[aria-label="필터 조건"]`, 'greater_than')
    check('값이 없는 규칙은 아직 적용되지 않는다고 말한다',
      await waitFor(`document.querySelector('[data-testid="db-filter-panel"]')?.textContent.includes('값을 넣으면 적용됩니다')`, 3000))
    check('값이 없는 규칙은 보내지 않는다 — 거부 오류도 없고 행도 그대로다',
      (await rowCount()) === 50 && !(await evaluate(`!!document.querySelector('[data-testid="db-toolbar-error"]')`)),
      `${await rowCount()}행 · ${await evaluate(`document.querySelector('[data-testid="db-toolbar-error"]')?.textContent ?? '오류 없음'`)}`)
    await clickOn(`${second} input[data-testid="db-filter-value"]`)
    await typeText('10')
    await key('Enter')
    check('★ 수량 > 10 필터가 저장되어 한 행만 남는다 — 값이 빈 첫 규칙이 저장을 막지 않는다',
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 1`, 10000), `${await rowCount()}행`)
    check('필터 칩이 조건을 말한다 — 수량 · 초과 · 10',
      await waitFor(`[...document.querySelectorAll('[data-testid="db-filter-chip"]')].some((e) => e.textContent === '수량 · 초과 · 10')`, 5000),
      await chipTexts('db-filter-chip'))
    check('★ 저장 뒤에도 값이 빈 규칙이 패널에 남는다 — 서버 렌더가 초안을 덮지 않는다',
      await evaluate(`!!document.querySelector('[data-testid="db-filter-panel"]') && document.querySelectorAll('[data-testid="db-filter-rule"]').length === 2`),
      `규칙 ${await evaluate(`document.querySelectorAll('[data-testid="db-filter-rule"]').length`)}줄`)

    await send('Page.reload')
    await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
    check('★ 새로고침해도 필터 · 정렬이 남는다 — 뷰에 저장된 공유 상태다',
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 1
          && document.querySelectorAll('[data-testid="db-filter-chip"]').length === 1 && document.querySelectorAll('[data-testid="db-sort-chip"]').length === 1`, 10000),
      `${await rowCount()}행 · ${await chipTexts('db-filter-chip')} · ${await chipTexts('db-sort-chip')}`)

    await clickOn('[data-testid="db-filter-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-filter-remove"]')`, 3000)
    await clickOn('[data-testid="db-filter-remove"]')
    check('규칙을 지우면 필터가 없어지고 다시 50행 + "더 보기"다',
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 50
          && !!document.querySelector('[data-testid="db-load-more"]') && !document.querySelector('[data-testid="db-filter-chip"]')`, 10000),
      `${await rowCount()}행`)
    await clickOn('[data-testid="db-filter-button"]')

    // ── 편집할 수 없는 필터 ──
    const viewUrl = `${BASE}/api/workspaces/${workspaceId}/views/${viewId}`
    const orFilter = { op: 'or', children: [
      { property_id: numberProp, operator: 'equals', value: 5 },
      { property_id: numberProp, operator: 'equals', value: 30 },
    ] }
    await fetch(viewUrl, { method: 'PATCH', headers: authed, body: JSON.stringify({ filter: orFilter }) })
    await send('Page.reload')
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 2`, 15000)
    await clickOn('[data-testid="db-filter-button"]')
    check('★ OR 필터는 규칙 줄로 펴진다 — 편집 불가 문구가 없고 그리고 · 또는 고르개가 "또는" 이다(FG-1)',
      await waitFor(`!document.querySelector('[data-testid="db-filter-not-editable"]') && document.querySelectorAll('[data-testid="db-filter-rule"]').length === 2
          && document.querySelector('[data-testid="db-filter-rule"]:nth-child(2) select[aria-label="그리고 또는"]')?.value === 'or'`, 3000))
    check('★ 패널을 열어도 서버의 OR 필터는 그대로다 — AND 로 다시 저장하지 않는다',
      (await (await fetch(viewUrl, { headers: authed })).json()).view?.filter?.op === 'or')
    await clickOn('[data-testid="db-filter-remove"]')
    await clickOn('[data-testid="db-filter-remove"]')
    check('규칙을 모두 지워 없앤다',
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 50 && !document.querySelector('[data-testid="db-filter-chip"]')`, 10000),
      `${await rowCount()}행`)

    // ── 속성(표시) ──
    await clickOn('[data-testid="db-properties-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-properties-panel"]')`, 3000)
    check('제목 속성의 표시 토글은 잠겨 있다 (F-04-12)',
      await evaluate(`document.querySelector('[data-testid="db-property-toggle"][data-property-id="${propIds[0]}"]')?.disabled === true`))
    await clickOn(`[data-testid="db-property-toggle"][data-property-id="${checkProp}"]`)
    check('★ 속성을 숨기면 표 머리에서 빠진다',
      await waitFor(`!document.querySelector('[data-testid="db-table"] thead th[data-property-id="${checkProp}"]')`, 10000))
    await clickOn('[data-testid="db-properties-button"]')

    // ── 이름 바꾸기 · 삭제 ──
    await clickOn(`th[data-property-id="${numberProp}"] [data-testid="db-column-menu"]`)
    await clickOn('[data-testid="db-column-rename"]')
    await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 새 이름'`, 3000)
    await evaluate(`document.activeElement.select()`)
    await typeText('개수')
    await clickOn('[data-testid="db-column-rename-save"]')
    check('★ 머리 메뉴로 이름을 바꾸면 머리와 정렬 칩이 함께 바뀐다',
      await waitFor(`document.querySelector('th[data-property-id="${numberProp}"]')?.textContent.includes('개수')
          && [...document.querySelectorAll('[data-testid="db-sort-chip"]')].some((e) => e.textContent.includes('개수'))`, 10000),
      await chipTexts('db-sort-chip'))

    await clickOn(`th[data-property-id="${selectProp}"] [data-testid="db-column-menu"]`)
    await clickOn('[data-testid="db-column-delete"]')
    check('삭제는 메뉴 안에서 한 번 더 묻는다', await waitFor(`!!document.querySelector('[data-testid="db-column-delete-confirm"]')`, 3000))
    await clickOn('[data-testid="db-column-delete-confirm"]')
    check('★ 속성을 지우면 머리에서 빠진다',
      await waitFor(`!document.querySelector('[data-testid="db-table"] thead th[data-property-id="${selectProp}"]')`, 10000))

    // ── 정렬 지우기 ──
    await clickOn('[data-testid="db-sort-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-sort-remove"]')`, 3000)
    await clickOn('[data-testid="db-sort-remove"]')
    check('정렬을 지우면 칩이 사라지고 만든 순서로 돌아온다',
      await waitFor(`!document.querySelector('[data-testid="db-sort-chip"]')
          && document.querySelector('[data-testid="db-table"] tbody tr td[data-cell$=":0"]')?.textContent === ${JSON.stringify(title1)}`, 10000),
      JSON.stringify((await titles()).slice(0, 2)))

    section('익스포트 (F-09-14)')
    // 규칙(누가 · 범위 · 크기 거부 · 첨부 바이트)은 `download.db.test.ts` · `http.test.ts` 가 본다. 여기서는
    // 버튼 → 요약 → 링크 → **브라우저가 실제로 ZIP 을 디스크에 받는** 길을 프로덕션 빌드로 끝까지 본다.
    // 받은 ZIP 은 python zipfile 로 읽는다(우리가 짜지 않은 구현, HANDOFF §3.3-63).
    const downloads = mkdtempSync(join(tmpdir(), 'nc-e2e-download-'))
    try {
      await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
      const { findPython, runPythonJson } = await import(new URL('../../../src/lib/testing/external-tools.ts', import.meta.url).href)
      const python = findPython()
      const readZip = (file) => python === null
        ? { bad: 'python 없음', names: [], texts: {}, error: 'python 을 찾지 못해 받은 ZIP 을 읽지 못했다' }
        : runPythonJson(python, [
            'import sys, json, zipfile',
            'z = zipfile.ZipFile(sys.argv[1])',
            'names = [i.filename for i in z.infolist()]',
            "texts = {n: z.read(n).decode('utf-8') for n in names if n.endswith(('.md', '.csv', '.json'))}",
            'print(json.dumps({"bad": z.testzip(), "names": names, "texts": texts}))',
          ].join('\n'), [file])
      /** 받기가 끝나 이름이 맞는 파일이 생길 때까지. 받는 중에는 `.crdownload` 로 있다. */
      const downloaded = async (match) => {
        for (let i = 0; i < 150; i += 1) {
          const found = readdirSync(downloads).find((name) => match(name))
          if (found) return found
          await sleep(100)
        }
        return null
      }
      const exportPanelText = () => evaluate(`document.querySelector('[data-testid="export-panel"]')?.textContent ?? '(패널 없음)'`)
      const summaryMatches = (pattern, ms = 15000) =>
        waitFor(`${pattern}.test(document.querySelector('[data-testid="export-summary"]')?.textContent ?? '')`, ms)

      // ── 페이지 — 본문 한 줄 + 하위 페이지 ──
      const stamp = Date.now()
      const exportTitle = `내보내기 ${stamp}`
      const childTitle = `하위 ${stamp}`
      const newPage = async (body) =>
        (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify(body) })).json()).page.id
      const exportPage = await newPage({ title: exportTitle })
      await newPage({ parentPageId: exportPage, title: childTitle })
      const current = await readBody(exportPage)
      const prepared = await savePageBody(ctx, exportPage, {
        blocks: [block(randomUUID(), 'paragraph', '익스포트 본문 한 줄'), ...current.doc.blocks],
      }, { expectedVersion: current.version })
      check('내보낼 페이지를 준비했다 — 본문 한 줄 + 하위 페이지', prepared.ok, JSON.stringify(prepared))

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${exportPage}` })
      await waitFor(`!!document.querySelector('[data-testid="export-button"]')`, 15000)
      await clickOn('[data-testid="export-button"]')
      check('★ 누르면 먼저 센다 — 페이지 2개가 들어간다고 말한다', await summaryMatches('/^페이지 2 · 최대 /'), await exportPanelText())

      const staying = await evaluate('location.href')
      await clickOn('[data-testid="export-download"]')
      const pageZip = await downloaded((name) => name === `${exportTitle}.zip`)
      check('★ 내려받기를 누르면 브라우저가 ZIP 을 디스크에 받는다 — 이름은 페이지 제목', pageZip !== null,
        readdirSync(downloads).join(', ') || '(빈 폴더)')
      check('받는 동안 화면을 떠나지 않는다', (await evaluate('location.href')) === staying)
      if (pageZip) {
        const zip = readZip(join(downloads, pageZip))
        check('★ 받은 ZIP 에 페이지 · 하위 페이지 · 보고서가 이 순서로 있다',
          zip.bad === null && same(zip.names, [`${exportTitle}.md`, `${exportTitle}/${childTitle}.md`, '_export_report.json']),
          zip.error ?? JSON.stringify(zip.names))
        const markdown = zip.texts[`${exportTitle}.md`] ?? ''
        check('본문 글자와 하위 페이지 링크가 들어 있다', markdown.includes('익스포트 본문 한 줄') && markdown.includes(`[${childTitle}](`),
          markdown.slice(0, 300))
        check('보고서가 요약과 같은 개수를 센다', JSON.parse(zip.texts['_export_report.json'] ?? '{}').counts?.pages === 2)
      }

      // ── 워크스페이스 — 소유자만 ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.general` })
      check('소유자의 설정 — 일반 절에 전체 내보내기가 있다(8g-2 — 홈에서 옮겼다)',
        await waitFor(`document.querySelector('[data-testid="export-button"]')?.textContent === '워크스페이스 내보내기'`, 15000))
      // 패널이 설 때까지 누른다 — 버튼의 글자는 서버가 그린 HTML 이라 화면이 살아나기(hydration) 전에 누른 클릭은 버려진다. 전체 판(서버가
      // 바쁘다)에서만 패널이 서지 않아 요약 · ZIP 둘이 떨어졌다
      for (let i = 0; i < 5; i += 1) {
        await clickOn('[data-testid="export-button"]')
        if (await waitFor(`!!document.querySelector('[data-testid="export-panel"]')`, 3000)) break
      }
      // 표의 수는 앞 절들이 만든 것에 따라 달라진다(7c-4 가 teamspace 에 표를 만든다) — 소유자가 볼 수 있는 표의 수로 묻는다.
      const visibleTables = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/databases`, { headers: authed })).json()).databases.length
      check('★ 워크스페이스 요약은 표와 그 행까지 센다', await summaryMatches(`/데이터베이스 ${visibleTables} · 행 \\d+ ·/`), await exportPanelText())
      await clickOn('[data-testid="export-download"]')
      const workspaceZip = await downloaded((name) => /^워크스페이스 \d{4}-\d{2}-\d{2}\.zip$/.test(name))
      check('★ 워크스페이스 전체 ZIP 을 받는다', workspaceZip !== null, readdirSync(downloads).join(', '))
      if (workspaceZip) {
        const zip = readZip(join(downloads, workspaceZip))
        const report = JSON.parse(zip.texts['_export_report.json'] ?? '{}')
        check('★ 워크스페이스 ZIP 에 표의 CSV 와 앞에서 내보낸 페이지가 있고, 보고서의 범위가 워크스페이스다',
          zip.bad === null && zip.names.includes(`${dbName}.csv`) && zip.names.includes(`${exportTitle}.md`) && report.scope?.kind === 'workspace',
          zip.error ?? `${report.scope?.kind} · ${zip.names.filter((n) => !n.includes('/')).join(', ')}`)
      }

      // ── 표 — 풀페이지 표는 워크스페이스 직속이라 페이지 내보내기로는 닿지 않는다 ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${databaseId}` })
      await waitFor(`!!document.querySelector('[data-testid="export-button"]')`, 15000)
      await clickOn('[data-testid="export-button"]')
      check('★ 표 화면에서도 내보낸다 — 표 하나와 그 행들', await summaryMatches('/^데이터베이스 1 · 행 \\d+ · 최대 /'), await exportPanelText())
    } finally {
      try {
        rmSync(downloads, { recursive: true, force: true })
      } catch {
        /* 임시 폴더 */
      }
    }
    if (sectionIf('내보내기 — HTML 형식 · 하위 페이지 빼기 (EX-2 · F-09-14)')) { try {
      // 규칙(HTML 의 이스케이프 · 링크 소독 · 손실 · `.html` 상대 링크)은 `html.test.ts` 가, 권한 거르기 · 정책 · 하위 페이지 빼기의 서버는
      // `download-html.db.test.ts` 가 본다. 여기서는 창에서 형식을 **고르고** 브라우저가 실제로 받은 ZIP 을 python zipfile 로 열어 본다.
      const downloads = mkdtempSync(join(tmpdir(), 'nc-e2e-download-html-'))
      try {
        await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
        const { findPython, runPythonJson } = await import(new URL('../../../src/lib/testing/external-tools.ts', import.meta.url).href)
        const python = findPython()
        const readZip = (file) => python === null
          ? { bad: 'python 없음', names: [], texts: {}, error: 'python 을 찾지 못해 받은 ZIP 을 읽지 못했다' }
          : runPythonJson(python, [
              'import sys, json, zipfile',
              'z = zipfile.ZipFile(sys.argv[1])',
              'names = [i.filename for i in z.infolist()]',
              "texts = {n: z.read(n).decode('utf-8') for n in names if n.endswith(('.md', '.html', '.csv', '.json'))}",
              'print(json.dumps({"bad": z.testzip(), "names": names, "texts": texts}))',
            ].join('\n'), [file])
        const downloaded = async (match) => {
          for (let i = 0; i < 150; i += 1) {
            const found = readdirSync(downloads).find((name) => match(name))
            if (found) return found
            await sleep(100)
          }
          return null
        }
        const exportPanelText = () => evaluate(`document.querySelector('[data-testid="export-panel"]')?.textContent ?? '(패널 없음)'`)
        const summaryMatches = (pattern, ms = 15000) =>
          waitFor(`${pattern}.test(document.querySelector('[data-testid="export-summary"]')?.textContent ?? '')`, ms)
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

        const stamp = Date.now()
        const htmlTitle = `HTML 내보내기 ${stamp}`
        const childTitle = `HTML 하위 ${stamp}`
        const newPage = async (body) =>
          (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify(body) })).json()).page.id
        const htmlPage = await newPage({ title: htmlTitle })
        await newPage({ parentPageId: htmlPage, title: childTitle })
        const current = await readBody(htmlPage)
        const prepared = await savePageBody(ctx, htmlPage, {
          blocks: [block(randomUUID(), 'paragraph', 'HTML 본문 <b>한 줄</b>'), ...current.doc.blocks],
        }, { expectedVersion: current.version })
        check('HTML 로 내보낼 페이지를 준비했다 — 본문 한 줄 + 하위 페이지', prepared.ok, JSON.stringify(prepared))

        // 열 때마다 창이 새로 마운트된다 — 단추를 누른 뒤 창 · 고르개가 서길 기다린다(창은 누를 때 받는 청크다)
        const openPanel = async () => {
          await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${htmlPage}` })
          await waitFor(`!!document.querySelector('[data-testid="export-button"]')`, 15000)
          for (let i = 0; i < 5; i += 1) {
            await clickOn('[data-testid="export-button"]')
            if (await waitFor(`!!document.querySelector('[data-testid="export-format-html"]')`, 5000)) return true
          }
          return false
        }

        check('★ 내보내기 창에 형식 고르개(Markdown & CSV · HTML)와 "하위 페이지 포함"(기본 켜짐)이 선다',
          (await openPanel())
            && (await evaluate(`document.querySelector('[data-testid="export-format-markdown"]')?.checked === true && document.querySelector('[data-testid="export-subpages"]')?.checked === true`)),
          await exportPanelText())
        check('기본은 Markdown 이다 — 요약이 페이지 2개', await summaryMatches('/^페이지 2 · 최대 /'), await exportPanelText())

        await clickOn('[data-testid="export-format-html"]')
        check('★ HTML 을 고르면 요약을 다시 받는다 — 같은 페이지 2개 · 제목이 HTML 로 바뀐다',
          (await waitFor(`document.querySelector('[data-testid="export-panel"]')?.textContent.includes('HTML · ZIP')`, 5000)) && (await summaryMatches('/^페이지 2 · 최대 /')),
          await exportPanelText())
        check('요약이 내려받기 링크에 format=html 을 싣는다', await evaluate(`(document.querySelector('[data-testid="export-download"]')?.getAttribute('href') ?? '').includes('format=html')`))
        // 내려받기는 한 번만 받는다 — 사용자당 10분에 10번(EX-1)이 전체 판의 다른 내보내기 절과 한 몫이다. 하위 페이지를 포함한 HTML ZIP 의 파일 목록 ·
        // `.html` 상대 링크는 `download-html.db.test.ts` 가 본다

        // ── 하위 페이지 빼기 ──
        await clickOn('[data-testid="export-subpages"]')
        check('★ "하위 페이지 포함"을 끄면 요약을 다시 센다 — 페이지 1개', await summaryMatches('/^페이지 1 · 최대 /'), await exportPanelText())
        check('내려받기 링크에 subpages=0 이 실린다', await evaluate(`(document.querySelector('[data-testid="export-download"]')?.getAttribute('href') ?? '').includes('subpages=0')`))
        await clickOn('[data-testid="export-download"]')
        const soloZip = await downloaded((name) => name === `${htmlTitle}.zip`)
        check('★ 고른 페이지만 담은 ZIP 을 받는다', soloZip !== null, readdirSync(downloads).join(', ') || '(빈 폴더)')
        if (soloZip) {
          const zip = readZip(join(downloads, soloZip))
          check('★ 하위 페이지 파일이 없다 — 페이지 · 보고서뿐', zip.bad === null && same(zip.names, [`${htmlTitle}.html`, '_export_report.json']), zip.error ?? JSON.stringify(zip.names))
          const doc = zip.texts[`${htmlTitle}.html`] ?? ''
          check('★ 완결된 HTML 문서 — 제목이 있고 본문 글자는 이스케이프돼 태그로 서지 않는다',
            doc.startsWith('<!doctype html>') && doc.includes(`<title>${htmlTitle}</title>`) && doc.includes(`<h1>${htmlTitle}</h1>`)
              && doc.includes('HTML 본문 &lt;b&gt;한 줄&lt;/b&gt;') && !doc.includes('<b>한'),
            doc.slice(0, 600))
          check('★ 본문의 하위 페이지 자리는 링크 없이 제목 글만 — 없는 파일로 가는 링크가 없다',
            doc.includes(childTitle) && !doc.includes('<a ') && !doc.includes('.html"'), doc.slice(0, 600))
        }

        // 워크스페이스 전체에는 이 고르개가 없다(늘 포함) — 형식 고르개는 있다
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.general` })
        await waitFor(`document.querySelector('[data-testid="export-button"]')?.textContent === '워크스페이스 내보내기'`, 15000)
        let wsOpen = false
        for (let i = 0; i < 5 && !wsOpen; i += 1) {
          await clickOn('[data-testid="export-button"]')
          wsOpen = await waitFor(`!!document.querySelector('[data-testid="export-format-html"]')`, 5000)
        }
        check('워크스페이스 내보내기 창에는 형식 고르개만 있고 "하위 페이지 포함"은 없다',
          wsOpen && (await evaluate(`!document.querySelector('[data-testid="export-subpages"]')`)), await exportPanelText())
      } finally {
        try {
          rmSync(downloads, { recursive: true, force: true })
        } catch {
          /* 임시 폴더 */
        }
      }
    } catch (thrown) { await sectionThrew(thrown) } }
    if (sectionIf('내보내기 — PDF(인쇄) (EX-3 · F-09-14)')) { try {
      // 규칙(권한 · 정책 · 하위 페이지 없음 · 스크립트 없음 · 응답 머리 · 앱 주소 링크)은 `print.db.test.ts` 가 본다. 여기서는 창에서 PDF(인쇄)를 **고르고** 숨은
      // iframe 이 서서 그 안에 페이지가 있고 부모가 print() 를 **한 번** 부르는 길과, 정책이 막으면 거부 문구를 보이는 길을 본다. 실제 인쇄 대화상자는 띄우지 않는다 —
      // 모든 프레임의 `window.print` 를 기록용으로 바꾼다. 내려받기 몫(사용자당 10분 10번 · EX-1)을 다른 내보내기 절과 나눠 쓰므로 두 번만 부른다
      const stamp = Date.now()
      const printTitle = `인쇄 ${stamp}`
      const printChild = `인쇄 하위 ${stamp}`
      const printBoss = await joinAs(workspaceId, await createUser(`EX-3 소유자 ${stamp}`), 'member')
      const asPrintBoss = { ...json, cookie: `nc_session=${printBoss.token}` }
      const printWs = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asPrintBoss, body: JSON.stringify({ name: `EX-3 ${stamp}` }) })).json()).workspaceId
      const printMate = await joinAs(printWs, await createUser(`EX-3 멤버 ${stamp}`), 'member')
      const { withTransaction } = await import(src('db/tx.ts'))
      const { writeExportPolicyIn } = await import(src('workspace/security-policy.ts'))
      const newPage = async (body) =>
        (await (await fetch(`${BASE}/api/workspaces/${printWs}/pages`, { method: 'POST', headers: asPrintBoss, body: JSON.stringify(body) })).json()).page.id
      const printPage = await newPage({ title: printTitle })
      await newPage({ parentPageId: printPage, title: printChild })

      const stub = await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(() => { const log = () => { try { (window.top.__printLog = window.top.__printLog || []).push(location.pathname) } catch (e) {} }; window.print = log })()`,
      })
      const exportPanelText = () => evaluate(`document.querySelector('[data-testid="export-panel"]')?.textContent ?? '(패널 없음)'`)
      const openPanel = async () => {
        await send('Page.navigate', { url: `${BASE}/w/${printWs}/${printPage}` })
        await waitFor(`!!document.querySelector('[data-testid="export-button"]')`, 15000)
        for (let i = 0; i < 5; i += 1) {
          await clickOn('[data-testid="export-button"]')
          if (await waitFor(`!!document.querySelector('[data-testid="export-format-print"]')`, 5000)) return true
        }
        return false
      }
      try {
        await browseAs(printBoss.token)
        check('★ 내보내기 창의 형식에 "PDF (인쇄)" 가 선다(페이지일 때)', await openPanel(), await exportPanelText())
        await clickOn('[data-testid="export-format-print"]')
        check('★ PDF(인쇄)를 고르면 요약이 사라지고 \'PDF로 저장\' 안내 · "하위 페이지 포함"(꺼짐 · PP-1)이 선다',
          (await waitFor(`!!document.querySelector('[data-testid="export-print"]')`, 5000))
            && (await evaluate(`document.querySelector('[data-testid="export-print-subpages"]')?.checked === false && !document.querySelector('[data-testid="export-subpages"]') && !document.querySelector('[data-testid="export-summary"]') &&(document.querySelector('[data-testid="export-print-hint"]')?.textContent ?? '').includes('PDF로 저장')`)),
          await exportPanelText())
        await clickOn('[data-testid="export-print"]')
        check('★ 숨은 sandbox iframe 이 서고 그 안에 페이지 제목이 있다 · 하위 페이지는 제목 글만 · 스크립트 없음',
          await waitFor(`(() => { const f = document.querySelector('[data-testid="export-print-frame"]'); const d = f && f.contentDocument; return !!d && d.title === ${JSON.stringify(printTitle)} && d.body.textContent.includes(${JSON.stringify(printChild)}) && !d.querySelector('script, a') && f.getAttribute('sandbox') === 'allow-same-origin allow-modals' })()`, 15000),
          await evaluate(`document.querySelector('[data-testid="export-print-frame"]')?.contentDocument?.documentElement?.outerHTML?.slice(0, 400) ?? '(iframe 없음)'`))
        check('★ 부모가 load 뒤에 print() 를 한 번 불렀다(문서 안에서 부른 것이 아니다)',
          await waitFor(`(window.__printLog ?? []).length === 1`, 10000), await evaluate(`JSON.stringify(window.__printLog ?? null)`))

        // 정책이 막으면(멤버) 문서 대신 거부 문구 — iframe 은 치워진다
        await withTransaction((tx) => writeExportPolicyIn(tx, printWs, false))
        await browseAs(printMate.token)
        check('멤버도 PDF(인쇄)를 고르는 창은 연다', await openPanel(), await exportPanelText())
        await clickOn('[data-testid="export-format-print"]')
        await waitFor(`!!document.querySelector('[data-testid="export-print"]')`, 5000)
        await clickOn('[data-testid="export-print"]')
        check('★ 내보내기 정책이 막으면 인쇄 문서 대신 정책 문구가 서고 iframe 은 없다 · print 도 부르지 않았다',
          (await waitFor(`(document.querySelector('[data-testid="export-error"]')?.textContent ?? '').includes('정책')`, 15000))
            && (await evaluate(`!document.querySelector('[data-testid="export-print-frame"]') && (window.__printLog ?? []).length === 0`)),
          await exportPanelText())
      } finally {
        await withTransaction((tx) => writeExportPolicyIn(tx, printWs, true)).catch(() => undefined)
        await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: stub.identifier }).catch(() => undefined)
        await browseAs(session).catch(() => undefined)
      }
    } catch (thrown) { await sectionThrew(thrown) } }
    if (sectionIf('행 페이지 내보내기 (RX-1 · F-09-14 · F-16-07)')) { try {
      // 행 페이지의 페이지 메뉴("···")에 내보내기가 선다 — 받은 Markdown 첫머리에 속성 줄(데이터베이스 내보내기 속 같은 행과 같은 글은 `download-row.db.test.ts`
      // 가 본다). 공유 · 옮기기는 여전히 없다(행의 권한 · 자리는 데이터베이스가 정한다). 내려받기는 한 번만 받는다 — 사용자당 10분에 10번(EX-1)이 다른
      // 내보내기 절과 한 몫이다. 자기 데이터를 스스로 만들고 끝에 치운다.
      const downloads = mkdtempSync(join(tmpdir(), 'nc-e2e-download-row-'))
      let dbId = null
      try {
        await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
        const { findPython, runPythonJson } = await import(new URL('../../../src/lib/testing/external-tools.ts', import.meta.url).href)
        const python = findPython()
        const stamp = Date.now()
        const rowTitle = `행 내보내기 ${stamp}`
        const created = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `RX1표${stamp}`, privateTop: true }) })).json()).database
        dbId = created?.id ?? null
        const addProp = async (name, type) =>
          (await (await fetch(`${apiUrl}/data-sources/${created.dataSourceId}/properties`, { method: 'POST', headers: authed, body: JSON.stringify({ name, type }) })).json())
        await addProp('수량', 'number')
        const schema = await addProp('메모', 'rich_text')
        const idOf = (name) => (schema?.schema?.properties ?? []).find((p) => p.name === name)?.id
        const row = (await (await fetch(`${apiUrl}/views/${created.defaultViewId}/rows`, {
          method: 'POST',
          headers: authed,
          body: JSON.stringify({ cells: [
            { propertyId: idOf('이름'), value: { type: 'title', title: [textRun(rowTitle)] } },
            { propertyId: idOf('수량'), value: { type: 'number', number: 42 } },
            { propertyId: idOf('메모'), value: { type: 'rich_text', rich_text: [textRun('내보낼 메모')] } },
          ] }),
        })).json()).row
        check('내보낼 행을 준비했다 — 표 · 열 둘 · 행 하나', !!dbId && !!row?.id, JSON.stringify({ dbId, row }))

        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${row?.id}` })
        check('행 페이지가 열린다 — 속성 묶음이 선다', await waitFor(`!!document.querySelector('[data-testid="row-properties"]')`, 15000), String(await evaluate('location.pathname')))
        await waitHydrated('[data-testid="page-menu"]', 15000)
        check('★ 행 페이지의 페이지 메뉴에 내보내기가 있다', await evaluate(`!!document.querySelector('[data-testid="export-button"]')`))
        check('공유 · 옮기기는 여전히 없다 — 행의 권한 · 자리는 데이터베이스가 정한다',
          await evaluate(`!document.querySelector('[data-testid="move-open"]') && ![...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유')`))

        await clickSelector('[data-testid="export-button"]')
        const summaryOk = await waitFor(`/^페이지 1 · 최대 /.test(document.querySelector('[data-testid="export-summary"]')?.textContent ?? '')`, 15000)
        check('★ 누르면 센다 — 페이지 1개(행은 표의 행으로 세지 않는다)', summaryOk, await evaluate(`document.querySelector('[data-testid="export-panel"]')?.textContent ?? '(패널 없음)'`))
        await clickSelector('[data-testid="export-download"]')
        let zipName = null
        for (let i = 0; i < 150 && zipName === null; i += 1) {
          zipName = readdirSync(downloads).find((name) => name === `${rowTitle}.zip`) ?? null
          if (zipName === null) await sleep(100)
        }
        check('★ 행의 ZIP 을 받는다', zipName !== null, readdirSync(downloads).join(', ') || '(빈 폴더)')
        if (zipName !== null && python !== null) {
          const zip = runPythonJson(python, [
            'import sys, json, zipfile',
            'z = zipfile.ZipFile(sys.argv[1])',
            'names = [i.filename for i in z.infolist()]',
            "texts = {n: z.read(n).decode('utf-8') for n in names if n.endswith(('.md', '.json'))}",
            'print(json.dumps({"bad": z.testzip(), "names": names, "texts": texts}))',
          ].join('\n'), [join(downloads, zipName)])
          const text = zip.texts[`${rowTitle}.md`] ?? ''
          check('★ 파일은 행 하나 — 행 · 보고서뿐', zip.bad === null && JSON.stringify(zip.names) === JSON.stringify([`${rowTitle}.md`, '_export_report.json']), JSON.stringify(zip.names))
          check('★ 첫머리에 속성 줄 — 열의 이름 · 값이 있고 제목 열은 줄이 아니다',
            text.includes('**수량**: 42') && text.includes('**메모**: 내보낼 메모') && !text.includes('**이름**'), text.slice(0, 400))
        }
      } finally {
        if (dbId !== null) await fetch(`${apiUrl}/pages/${dbId}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
        try {
          rmSync(downloads, { recursive: true, force: true })
        } catch {
          /* 임시 폴더 */
        }
      }
    } catch (thrown) { await sectionThrew(thrown) } }
    if (sectionIf('데이터베이스 보드 (보드 4b · F-04-03 · F-04-11)')) { try {
    // 규칙(드롭 자리 · 상태 · 되돌리기)은 `board-drag.test.ts` 가, 서버(셀 값 + 자리 한 트랜잭션 · 그룹 질의 · 커서)는
    // `group.db.test.ts` 가 본다. 여기서는 **실제 포인터로** 카드를 끌어 놓는 길과, 그 결과가 서버에 남는지를 본다.
    // ⚠ 익스포트 절 **뒤**에 있다 — 그 절의 워크스페이스 요약이 표 개수(1)를 센다. 이 절은 표를 둘 더 만든다.
      const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)

      // ── 그룹으로 삼을 속성이 없으면 보드를 만들 수 없다 (§3.2-27) ──
      const bare = (await api('POST', '/databases', { name: `보드 없음 ${Date.now()}` })).body.database
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${bare.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-view-add"]')`, 15000)
      await clickOn('[data-testid="db-view-add"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-add-board"]')`, 3000)
      await clickOn('[data-testid="db-view-add-board"]')
      check('★ select · checkbox 속성이 없는 표에서 보드를 만들면 이유를 말한다(group_required) — 속성을 대신 만들지 않는다',
        (await waitFor(`document.querySelector('[data-testid="db-view-add-error"]')?.textContent.includes('그룹 기준')`, 8000))   // 열린 "+" 창 안에 선다(OV-2)
          && (await api('GET', `/databases/${bare.id}/views`)).body.views.length === 1,
        await evaluate(`document.querySelector('[data-testid="db-view-add-error"]')?.textContent ?? '(오류 없음)'`))

      // ── 보드용 표: 상태(select) · 완료(checkbox) · 행 다섯 ──
      const db = (await api('POST', '/databases', { name: `보드 ${Date.now()}` })).body.database
      const dsId = db.dataSourceId
      const tableViewId = db.defaultViewId
      const statusProp = (await api('POST', `/data-sources/${dsId}/properties`, { name: '상태', type: 'select' })).body.property.id
      const doneProp = (await api('POST', `/data-sources/${dsId}/properties`, { name: '완료', type: 'checkbox' })).body.property.id
      const option = async (name) =>
        (await api('POST', `/data-sources/${dsId}/properties/${statusProp}/options`, { name })).body.option.id
      const todo = await option('할 일')
      const doing = await option('진행 중')
      const doneOpt = await option('완료')
      await option('보류') // 행이 없는 옵션 — 빈 그룹 숨김을 본다
      const titleProp = (await api('GET', `/views/${tableViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const addRow = async (title, status, done = false) =>
        (await api('POST', `/views/${tableViewId}/rows`, { cells: [
          { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
          ...(status ? [{ propertyId: statusProp, value: { type: 'select', select: { id: status } } }] : []),
          ...(done ? [{ propertyId: doneProp, value: { type: 'checkbox', checkbox: true } }] : []),
        ] })).body.row.id
      const rowA = await addRow('A 카드', todo)
      const rowB = await addRow('B 카드', todo)
      const rowC = await addRow('C 카드', todo, true)
      const rowD = await addRow('D 카드', doing)
      const rowE = await addRow('E 카드', null)
      const rowOf = async (rowId) => (await api('GET', `/views/${tableViewId}/rows`)).body.rows.find((r) => r.id === rowId)
      const statusOf = async (rowId) => (await rowOf(rowId))?.properties[statusProp]?.select?.id ?? null

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
      await clickOn('[data-testid="db-view-add"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-add-board"]')`, 3000)
      await clickOn('[data-testid="db-view-add-board"]')
      check('★ "+ 보드 만들기" → 새 탭이 서고 보드가 그려진다 — 그룹은 첫 select(상태)가 자동으로 잡힌다',
        await waitFor(`new URL(location.href).searchParams.get('v') && !!document.querySelector('[data-testid="db-board"]')
            && document.querySelector('[data-testid="db-view-tab"][aria-current="page"]')?.dataset.viewType === 'board'`, 15000))
      const boardViewId = await evaluate(`new URL(location.href).searchParams.get('v')`)
      const columnsOf = () => evaluate(`[...document.querySelectorAll('[data-testid="db-board-column"]')]
          .map((c) => c.getAttribute('aria-label') + ':' + c.querySelector('[data-testid="db-board-count"]').textContent)`)
      const labelsOf = () => evaluate(`[...document.querySelectorAll('[data-testid="db-board-column"]')].map((c) => c.getAttribute('aria-label'))`)
      const cardsIn = (key) => evaluate(`[...document.querySelectorAll('[data-testid="db-board-column"][data-group-key="${key}"] [data-row-id]')].map((c) => c.dataset.rowId)`)
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
      check('★ 열은 "상태 없음" · 옵션 순서이고, 머리의 숫자는 그 그룹의 행 수다',
        same(await columnsOf(), ['상태 없음:1', '할 일:3', '진행 중:1', '완료:0', '보류:0']), JSON.stringify(await columnsOf()))
      check('카드는 제목과 배지(체크된 완료)를 보여 준다 — 그룹 프로퍼티 자체는 배지에 없다',
        await evaluate(`(() => { const c = document.querySelector('[data-row-id="${rowC}"]')
            return c?.querySelector('[data-testid="db-board-card-title"]')?.textContent === 'C 카드'
              && [...c.querySelectorAll('[data-testid="db-board-badge"]')].map((b) => b.textContent).join('|') === '☑ 완료' })()`))
      check('값이 빈 배지는 그리지 않는다 — A 카드에는 배지가 없다',
        await evaluate(`document.querySelectorAll('[data-row-id="${rowA}"] [data-testid="db-board-badge"]').length === 0`))

      // ── 드래그 ──
      const cardRect = (rowId) => rect(`[data-testid="db-board"] [data-row-id="${rowId}"]`)
      const columnRect = (key) => rect(`[data-testid="db-board-column"][data-group-key="${key}"]`)
      /** 카드 한가운데를 잡아 (tx, ty) 로 끈다. 놓지 않으면 드래그 중 상태로 돌아온다. */
      const dragCard = async (rowId, tx, ty, { drop = true } = {}) => {
        const r = await cardRect(rowId)
        const sx = r.x + r.w / 2
        const sy = r.y + r.h / 2
        await move(sx, sy)
        await press(sx, sy)
        for (let i = 1; i <= 10; i += 1) {
          await move(sx + ((tx - sx) * i) / 10, sy + ((ty - sy) * i) / 10, true)
          await sleep(16)
        }
        if (drop) {
          await release(tx, ty)
          await sleep(80)
        }
      }
      const dropShown = () => evaluate(`!!document.querySelector('[data-testid="db-board-drop"]')`)

      // A 를 "진행 중" 열의 맨 뒤로. 놓기 전에 자리 표시가 그 열에 선다.
      const doingCol = await columnRect(doing)
      const doingEnd = { x: doingCol.x + doingCol.w / 2, y: doingCol.y + doingCol.h - 10 }
      await dragCard(rowA, doingEnd.x, doingEnd.y, { drop: false })
      check('★ 끄는 동안 자리 표시가 대상 열에 서고 카드는 흐려진다',
        await evaluate(`!!document.querySelector('[data-testid="db-board-column"][data-group-key="${doing}"][data-drop-target] [data-testid="db-board-drop"]')
            && document.querySelector('[data-row-id="${rowA}"]')?.dataset.dragging === 'true'`))
      await release(doingEnd.x, doingEnd.y)
      check('★ 놓으면 카드가 그 열로 옮겨 가고 머리 숫자가 따라간다(낙관적)',
        (await waitFor(`!document.querySelector('[data-testid="db-board-drop"]') && !document.querySelector('[data-dragging]')`, 3000))
          && same(await cardsIn(doing), [rowD, rowA])
          && same(await columnsOf(), ['상태 없음:1', '할 일:2', '진행 중:2', '완료:0', '보류:0']),
        JSON.stringify(await columnsOf()))
      check('★ 서버에 셀 값이 남았다 — 드롭 = 요청 하나(셀 값 + 자리)', await poll(async () => (await statusOf(rowA)) === doing))

      // 열 안 재정렬: C 를 B 앞으로 (할 일: B, C → C, B)
      const bRect = await cardRect(rowB)
      await dragCard(rowC, bRect.x + bRect.w / 2, bRect.y + 4)
      check('★ 열 안에서 끌어 놓으면 순서가 바뀐다 — C 가 B 앞',
        await waitFor(`JSON.stringify([...document.querySelectorAll('[data-group-key="${todo}"] [data-row-id]')].map((c) => c.dataset.rowId)) === ${JSON.stringify(JSON.stringify([rowC, rowB]))}`, 3000),
        JSON.stringify(await cardsIn(todo)))
      await sleep(400) // 요청이 끝나길
      await send('Page.reload')
      await waitFor(`!!document.querySelector('[data-testid="db-board"]')`, 15000)
      check('★ 새로고침해도 열 · 순서가 남는다 — 자리의 정본은 서버(row_position)다',
        same(await cardsIn(todo), [rowC, rowB]) && same(await cardsIn(doing), [rowD, rowA]),
        `${JSON.stringify(await cardsIn(todo))} · ${JSON.stringify(await cardsIn(doing))}`)

      // 제자리 드롭은 요청을 만들지 않는다 — 버전이 그대로다
      const versionBefore = (await rowOf(rowB)).version
      const bNow = await cardRect(rowB)
      await dragCard(rowB, bNow.x + bNow.w / 2, bNow.y + bNow.h - 4)
      await sleep(300)
      check('★ 제자리(마지막 카드의 아래쪽)에 놓으면 요청을 보내지 않는다 — 버전이 그대로다',
        (await rowOf(rowB)).version === versionBefore && same(await cardsIn(todo), [rowC, rowB]))

      // ── 열 머리의 + : 그 그룹 값이 미리 채워진 새 카드 ──
      await clickOn(`[data-testid="db-board-column"][data-group-key="${doneOpt}"] [data-testid="db-board-add"]`)
      check('★ 열의 + 는 그 그룹 값이 미리 채워진 카드를 만들고 제목 입력칸을 연다',
        await waitFor(`document.activeElement?.matches('[data-testid="db-board-title-input"]')
            && document.querySelectorAll('[data-group-key="${doneOpt}"] [data-row-id]').length === 1`, 8000))
      const newCard = await evaluate(`document.querySelector('[data-group-key="${doneOpt}"] [data-row-id]')?.dataset.rowId`)
      await typeText('새 카드')
      await key('Enter')
      check('★ Enter 로 제목이 저장되고, 서버의 상태 값은 완료다',
        (await waitFor(`document.querySelector('[data-row-id="${newCard}"] [data-testid="db-board-card-title"]')?.textContent === '새 카드'`, 5000))
          && (await poll(async () => (await statusOf(newCard)) === doneOpt && (await rowOf(newCard))?.title === '새 카드')),
        JSON.stringify(await rowOf(newCard)))

      // ── 그룹 숨기기 · 보이기 (edit_structure) ──
      await clickOn(`[data-testid="db-board-column"][data-group-key=""] [data-testid="db-board-hide"]`)
      check('★ 열 머리에서 숨기면 열이 빠지고 "숨긴 그룹" 띠에 숫자와 함께 남는다',
        await waitFor(`!document.querySelector('[data-testid="db-board-column"][data-group-key=""]')
            && document.querySelector('[data-testid="db-board-hidden-group"]')?.textContent.includes('상태 없음')`, 10000))
      const strip = await rect('[data-testid="db-board-hidden"]')
      await dragCard(rowB, strip.x + 20, strip.y + strip.h / 2, { drop: false })
      check('숨긴 그룹으로는 끌어 놓을 수 없다 — 띠에는 자리 표시가 서지 않는다',
        !(await evaluate(`!!document.querySelector('[data-testid="db-board-hidden"] [data-testid="db-board-drop"]')`)))
      await key('Escape')
      check('Esc 로 취소하면 흐림과 자리 표시가 걷힌다',
        await waitFor(`!document.querySelector('[data-dragging]') && !document.querySelector('[data-testid="db-board-drop"]')`, 2000))
      await release(strip.x + 20, strip.y + strip.h / 2)
      await sleep(200)
      check('취소한 드래그는 아무것도 바꾸지 않는다', same(await cardsIn(todo), [rowC, rowB]))
      await clickOn('[data-testid="db-board-show"]')
      check('★ "보이기" 로 돌아온다',
        await waitFor(`!!document.querySelector('[data-testid="db-board-column"][data-group-key=""]') && !document.querySelector('[data-testid="db-board-hidden"]')`, 10000))

      // ── 도구줄 "그룹" 패널: 빈 그룹 숨기기 · 그룹 기준 바꾸기 ──
      const pickGroupProperty = (propertyId) => evaluate(`(() => {
          const s = document.querySelector('[data-testid="db-group-property"]')
          s.value = ${JSON.stringify(propertyId)}
          s.dispatchEvent(new Event('change', { bubbles: true }))
        })()`)
      await clickOn('[data-testid="db-group-button"]')
      await waitFor(`!!document.querySelector('[data-testid="db-group-panel"]')`, 3000)
      check('그룹 패널은 그룹 기준 · 빈 그룹 숨기기 · 그룹별 보이기를 보여 준다',
        await evaluate(`document.querySelector('[data-testid="db-group-property"]')?.value === '${statusProp}'
            && document.querySelectorAll('[data-testid="db-group-visible"]').length === 5`))
      await clickOn('[data-testid="db-group-hide-empty"]')
      check('★ 빈 그룹 숨기기 — 행이 없는 "보류" 열이 빠진다(완료는 새 카드가 있어 남는다)',
        await waitFor(`JSON.stringify([...document.querySelectorAll('[data-testid="db-board-column"]')].map((c) => c.getAttribute('aria-label'))) === ${JSON.stringify(JSON.stringify(['상태 없음', '할 일', '진행 중', '완료']))}`, 10000),
        JSON.stringify(await labelsOf()))
      await pickGroupProperty(doneProp)
      check('★ 그룹 기준을 체크박스로 바꾸면 열이 "체크 안 됨 · 체크됨" 이 된다',
        await waitFor(`JSON.stringify([...document.querySelectorAll('[data-testid="db-board-column"]')].map((c) => c.getAttribute('aria-label'))) === ${JSON.stringify(JSON.stringify(['체크 안 됨', '체크됨']))}`, 10000),
        JSON.stringify(await labelsOf()))
      check('체크됨 열에 C 카드가 있다', same(await cardsIn('true'), [rowC]), JSON.stringify(await cardsIn('true')))
      await pickGroupProperty(statusProp)
      await waitFor(`document.querySelector('[data-testid="db-board-column"]')?.getAttribute('aria-label') === '상태 없음'`, 10000)
      await clickOn('[data-testid="db-group-button"]')

      // ── 정렬이 걸린 보드: 열 안 이동은 없고, 열 사이 이동은 셀 값만 ──
      await api('PATCH', `/views/${boardViewId}`, { sorts: [{ property_id: titleProp, direction: 'asc' }] })
      await send('Page.reload')
      await waitFor(`document.querySelector('[data-testid="db-board"]')?.dataset.manualOrder === 'false'`, 15000)
      check('★ 정렬이 걸리면 열 안 순서는 정렬이 정한다 — 할 일: B, C (제목 오름차순 · 자리는 무시)',
        same(await cardsIn(todo), [rowB, rowC]), JSON.stringify(await cardsIn(todo)))
      const bSorted = await cardRect(rowB)
      await dragCard(rowC, bSorted.x + bSorted.w / 2, bSorted.y + 4, { drop: false })
      check('★ 정렬된 보드에서는 열 안에 자리 표시가 서지 않는다', !(await dropShown()))
      await release(bSorted.x + bSorted.w / 2, bSorted.y + 4)
      await sleep(200)
      check('놓아도 순서가 그대로다', same(await cardsIn(todo), [rowB, rowC]))
      const noneCol = await columnRect('')
      await dragCard(rowB, noneCol.x + noneCol.w / 2, noneCol.y + noneCol.h - 10)
      check('★ 정렬된 보드의 열 사이 이동은 셀 값만 바꾸고 자리는 정렬이 정한다 — 상태 없음: B, E',
        (await waitFor(`JSON.stringify([...document.querySelectorAll('[data-group-key=""] [data-row-id]')].map((c) => c.dataset.rowId)) === ${JSON.stringify(JSON.stringify([rowB, rowE]))}`, 5000))
          && (await poll(async () => (await statusOf(rowB)) === null)),
        JSON.stringify(await cardsIn('')))
      await api('PATCH', `/views/${boardViewId}`, { sorts: [] })

      // ── 종류 바꾸기: 보드 ↔ 표 ──
      await clickOn('[data-testid="db-view-menu"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-type-table"]')`, 3000)
      await clickOn('[data-testid="db-view-type-table"]')
      check('★ 뷰 메뉴로 표로 바꾸면 같은 뷰가 표로 그려진다',
        await waitFor(`!!document.querySelector('[data-testid="db-table"]') && !document.querySelector('[data-testid="db-board"]')
            && document.querySelector('[data-testid="db-view-tab"][aria-current="page"]')?.dataset.viewType === 'table'`, 10000))
      await clickOn('[data-testid="db-view-menu"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-type-board"]')`, 3000)
      await clickOn('[data-testid="db-view-type-board"]')
      check('다시 보드로 — 그룹 설정(빈 그룹 숨김)이 남아 있다',
        (await waitFor(`!!document.querySelector('[data-testid="db-board"]')`, 10000)) && !(await labelsOf()).includes('보류'),
        JSON.stringify(await labelsOf()))

      // ── 그룹 프로퍼티가 지워지면 "그룹 기준을 고르라" (§3.2-26) ──
      await api('DELETE', `/data-sources/${dsId}/properties/${statusProp}`)
      await send('Page.reload')
      check('★ 그룹 프로퍼티를 지우면 보드는 다른 속성을 자동으로 고르지 않고 고르라고 말한다',
        await waitFor(`!!document.querySelector('[data-testid="db-board-needs-group"]') && !document.querySelector('[data-testid="db-board"]')`, 15000))
      await clickOn('[data-testid="db-group-button"]')
      await waitFor(`!!document.querySelector('[data-testid="db-group-panel"]')`, 3000)
      await pickGroupProperty(doneProp)
      check('그룹 패널에서 체크박스 속성을 고르면 보드가 돌아온다',
        await waitFor(`!!document.querySelector('[data-testid="db-board"]') && document.querySelectorAll('[data-testid="db-board-column"]').length === 2`, 10000),
        JSON.stringify(await labelsOf()))
      await clickOn('[data-testid="db-group-button"]')
    } catch (thrown) { await sectionThrew(thrown) } }
    if (sectionIf('데이터베이스 상태 속성 (보드 4c-1 · F-03-05)')) { try {
    // 값 계약 · 그룹 불변식 · 기본 옵션 · 옵션 순서는 `status.db.test.ts` · `verify-schema` ⑭ 가 본다. 여기서는 화면이
    // 그것을 **보여 주는지**를 본다 — 색 점 칩 · 그룹 머리로 구획된 편집기 · 새 옵션의 자리 · 보드의 자동 선택.
    // ⚠ 익스포트 절 **뒤**에 있다(표를 하나 더 만든다 — 보드 절 머리말과 같은 이유).
      const created = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/databases`, {
        method: 'POST', headers: authed, body: JSON.stringify({ name: `상태 ${Date.now()}` }),
      })).json()
      const statusDb = created.database
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${statusDb.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-add-column"]')`, 15000)

      await addColumn('진행', 'status')
      const statusProp = await evaluate(`[...document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]')].at(-1)?.dataset.propertyId`)
      check('★ 상태 속성을 더하면 머리에 붙는다', await evaluate(`document.querySelector('th[data-property-id="${statusProp}"]')?.textContent.includes('진행')`))

      // ── 새 행은 기본 옵션을 받는다 ──
      await clickOn('[data-testid="db-add-row"]')
      await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 8000)
      await typeText('첫 일')
      await key('Enter')
      check('★ 새 행은 기본 옵션 "시작 전"을 받는다 — 색 점이 있는 칩(select 의 칩과 다르다)',
        await waitFor(`(() => { const chip = document.querySelector('td[data-cell="0:1"] [data-testid="db-option-chip"]')
            return chip?.textContent === '시작 전' && chip.dataset.statusGroup === 'todo' && chip.querySelector('span[aria-hidden]') !== null })()`, 8000),
        await evaluate(`document.querySelector('td[data-cell="0:1"]')?.innerHTML ?? '(칸 없음)'`))

      // ── 편집기: 그룹 머리 셋 · 새 옵션은 "할 일" 그룹에 ──
      const openStatusEditor = async () => {
        await clickOn('td[data-cell="0:1"]')
        await clickOn('td[data-cell="0:1"]')
        return waitFor(`document.activeElement?.matches('[data-testid="db-select-input"]')`, 3000)
      }
      const optionNames = () => evaluate(`[...document.querySelectorAll('[data-testid="db-option"] [data-testid="db-option-chip"]')].map((e) => e.textContent)`)
      check('상태 칸을 두 번 누르면 옵션 편집기가 열린다', await openStatusEditor())
      check('★ 편집기가 그룹 머리 셋으로 구획된다 — 할 일 · 진행 중 · 완료',
        JSON.stringify(await evaluate(`[...document.querySelectorAll('[data-testid="db-status-group"]')].map((e) => e.textContent)`))
          === JSON.stringify(['할 일', '진행 중', '완료']))
      await typeText('검토')
      check('★ 새 옵션은 어느 그룹에 생기는지 말한다 — "할 일 그룹에"',
        await waitFor(`document.querySelector('[data-testid="db-create-option"]')?.textContent.includes('할 일 그룹에')`, 3000),
        await evaluate(`document.querySelector('[data-testid="db-create-option"]')?.textContent ?? '(없음)'`))
      await clickOn('[data-testid="db-create-option"]')
      check('만든 옵션이 칸에 들어간다 — 할 일 그룹의 칩',
        await waitFor(`(() => { const chip = document.querySelector('td[data-cell="0:1"] [data-testid="db-option-chip"]')
            return !document.querySelector('[data-testid="db-select-editor"]') && chip?.textContent === '검토' && chip.dataset.statusGroup === 'todo' })()`, 8000))
      await openStatusEditor()
      check('★ 새 옵션은 자기 그룹의 끝에 선다 — 새로고침 없이도 서버가 읽어 주는 순서다(완료 뒤가 아니다)',
        JSON.stringify(await optionNames()) === JSON.stringify(['시작 전', '검토', '진행 중', '완료']), JSON.stringify(await optionNames()))
      await key('Escape')
      await send('Page.reload')
      await waitFor(`!!document.querySelector('td[data-cell="0:1"] [data-testid="db-option-chip"]')`, 15000)
      await openStatusEditor()
      check('새로고침해도 같은 순서다', JSON.stringify(await optionNames()) === JSON.stringify(['시작 전', '검토', '진행 중', '완료']),
        JSON.stringify(await optionNames()))
      await key('Escape')

      // ── 보드: status 가 그룹 기준으로 잡힌다 · "없음" 열의 + 는 그 열에 남는다 ──
      await clickOn('[data-testid="db-view-add"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-add-board"]')`, 3000)
      await clickOn('[data-testid="db-view-add-board"]')
      await waitFor(`!!document.querySelector('[data-testid="db-board"]')`, 15000)
      const boardColumns = () => evaluate(`[...document.querySelectorAll('[data-testid="db-board-column"]')]
          .map((c) => c.getAttribute('aria-label') + ':' + c.querySelector('[data-testid="db-board-count"]').textContent)`)
      check('★ 보드를 만들면 상태 속성이 그룹 기준으로 잡히고 열이 그룹 순서다',
        JSON.stringify(await boardColumns()) === JSON.stringify(['진행 없음:0', '시작 전:0', '검토:1', '진행 중:0', '완료:0']),
        JSON.stringify(await boardColumns()))
      await clickOn(`[data-testid="db-board-column"][data-group-key=""] [data-testid="db-board-add"]`)
      await waitFor(`document.activeElement?.matches('[data-testid="db-board-title-input"]')`, 8000)
      await typeText('빈 카드')
      await key('Enter')
      check('★ "없음" 열의 + 로 만든 카드는 그 열에 남는다 — 기본 옵션의 열로 가지 않는다',
        (await waitFor(`document.querySelector('[data-group-key=""] [data-testid="db-board-card-title"]')?.textContent === '빈 카드'`, 5000))
          && JSON.stringify(await boardColumns()) === JSON.stringify(['진행 없음:1', '시작 전:0', '검토:1', '진행 중:0', '완료:0']),
        JSON.stringify(await boardColumns()))
      await send('Page.reload')
      await waitFor(`!!document.querySelector('[data-testid="db-board"]')`, 15000)
      check('새로고침해도 그 열에 있다 — 서버에도 빈 값으로 남았다',
        JSON.stringify(await boardColumns()) === JSON.stringify(['진행 없음:1', '시작 전:0', '검토:1', '진행 중:0', '완료:0']),
        JSON.stringify(await boardColumns()))
    } catch (thrown) { await sectionThrew(thrown) } }
    if (sectionIf('늦게 받는 열 추가 · 열 메뉴 (FX-19 · BD-4)')) { try {
    // 열 추가 · 열 머리 메뉴는 몸을 늦게 받는다(BD-4 `column-controls-lazy.tsx`). 청크가 오기 전에 누르면 `Suspense` 로 기다리고, 온 뒤에
    // 누르면 받아 둔 몸을 그 자리에서 그린다. 고치기 전에는 그 둘을 **렌더마다** 골랐다 — 기다려서 연 몸이 다음 렌더(열이 붙어 표가 다시
    // 그려질 때)에 받아 둔 몸으로 바뀌며 새로 마운트되고(`defaultOpen`), 닫은 폼이 다시 열렸다. 누름이 청크보다 먼저일 때만 생겨 4c-1 이
    // 전체 판(9e60f50 · 3a91b1c)에서만 가끔 떨어졌다 — 다시 열린 "속성 추가" 폼이 상태 칸을 덮어 두 번 누름을 가로챘다.
    // 여기서는 두 몸의 청크를 **붙잡아** 그 차례를 반드시 만든다(빌드의 청크에서 몸의 testid 로 찾는다).
      const chunkDir = join(ROOT, '.next', 'static', 'chunks')
      const chunksWith = (needle) => readdirSync(chunkDir).filter((name) => name.endsWith('.js') && readFileSync(join(chunkDir, name), 'utf8').includes(needle))
      const lateChunks = [...new Set([...chunksWith('db-add-column-form'), ...chunksWith('db-column-menu-panel')])]
      check('전제 — 열 추가 · 열 메뉴 몸의 청크를 빌드에서 찾았다', lateChunks.length > 0, JSON.stringify(lateChunks))
      const lateCreated = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/databases`, {
        method: 'POST', headers: authed, body: JSON.stringify({ name: `늦은 몸 ${Date.now()}` }),
      })).json()
      const lateDb = lateCreated.database
      const expanded = (sel) => evaluate(`document.querySelector('${sel}')?.getAttribute('aria-expanded') === 'true'`)
      /** 몸의 청크를 붙잡은 채 표를 열고 껍데기를 누른다 — 하이드레이트 전의 누름은 흘러가므로 눌림(aria-expanded)이 설 때까지 · 놓은 뒤 돌려준다. */
      const pressWhileHeld = async (sel) => {
        // 앞 절들이 이미 받은 청크는 캐시 · 서비스 워커(오프라인 OF-*)의 저장소에서 와 가로채기를 거치지 않는다 — 붙잡는 동안 둘 다 건너뛴다
        await send('Network.setCacheDisabled', { cacheDisabled: true })
        await send('Network.setBypassServiceWorker', { bypass: true })
        await send('Fetch.enable', { patterns: lateChunks.map((name) => ({ urlPattern: `*/_next/static/chunks/${name}*`, requestStage: 'Request' })) })
        let held = false
        let detail = ''
        try {
          await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${lateDb.id}` })
          await waitFor(`!!document.querySelector('${sel}')`, 15000)
          for (let i = 0; i < 60 && !(await expanded(sel)); i += 1) {
            await clickOn(sel)
            await sleep(150)
          }
          held = pausedCount() > 0 && (await expanded(sel))
          detail = JSON.stringify({ paused: pausedCount(), expanded: await expanded(sel),
            loaded: await evaluate(`performance.getEntriesByType('resource').filter((e) => ${JSON.stringify(lateChunks)}.some((n) => e.name.includes(n))).map((e) => e.name.split('/').pop() + ':' + e.transferSize)`) })
        } finally {
          await send('Fetch.disable')
          await releasePaused()
          await send('Network.setBypassServiceWorker', { bypass: false })
          await send('Network.setCacheDisabled', { cacheDisabled: false })
        }
        return { held, detail }
      }

      // ── 열 추가 — 기다려서 연 폼으로 열을 더하면 폼이 닫힌 채다 ──
      const addHeld = await pressWhileHeld('[data-testid="db-add-column"]')
      check('전제 — 몸의 청크가 붙잡힌 채 "+" 가 눌렸다', addHeld.held, addHeld.detail)
      check('청크가 오면 기다리던 누름대로 "속성 추가" 폼이 열린다',
        await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 10000))
      await typeText('늦은 열')
      await clickOn('[data-testid="db-add-column-form"] button[type="submit"]')
      await waitFor(`[...document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]')].some((th) => th.textContent.includes('늦은 열'))`, 10000)
      await sleep(800)
      check('★ 열이 붙어 표가 다시 그려져도 "속성 추가" 폼이 다시 열리지 않는다 — 껍데기가 누른 순간의 길을 지킨다',
        await evaluate(`!document.querySelector('[data-testid="db-add-column-form"]')`),
        await evaluate(`document.querySelector('[data-testid="db-add-column-form"]')?.outerHTML.slice(0, 120) ?? ''`))

      // ── 열 머리 메뉴 — 기다려서 연 메뉴를 닫은 뒤 표가 다시 그려져도 닫힌 채다 ──
      // 메뉴 안의 동작(이름 바꾸기 · 정렬)은 머리 칸을 새로 세워 껍데기까지 새로 마운트하므로 이 결함을 가린다 — Esc 로 닫고 행을 더한다
      const titleMenu = '[data-testid="db-table"] thead th[data-property-id] [data-testid="db-column-menu"]'
      const menuHeld = await pressWhileHeld(titleMenu)
      check('전제 — 몸의 청크가 붙잡힌 채 "⋯" 가 눌렸다', menuHeld.held, menuHeld.detail)
      check('청크가 오면 기다리던 누름대로 열 메뉴가 열린다',
        await waitFor(`!!document.querySelector('[data-testid="db-column-menu-panel"]')`, 10000))
      await key('Escape')
      await waitFor(`!document.querySelector('[data-testid="db-column-menu-panel"]')`, 3000)
      const rowsBefore = await evaluate(`document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]').length`)
      await clickOn('[data-testid="db-add-row"]')
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]').length > ${rowsBefore}`, 10000)
      await key('Escape')
      await sleep(800)
      check('★ 닫은 뒤 행이 붙어 표가 다시 그려져도 열 메뉴가 다시 열리지 않는다',
        await evaluate(`!document.querySelector('[data-testid="db-column-menu-panel"]')`))
    } catch (thrown) { await sectionThrew(thrown) } }
    if (sectionIf('데이터베이스 List 뷰 (보드 4c-2 · F-04-04)')) { try {
    // 어느 칸을 접는지 · 제목이 앞인지는 `list-layout.test.ts` 가, 서버(그룹 없이 만들어진다 · 모양만 바뀐다)는
    // `view.db.test.ts` 가 본다. 여기서는 **같은 격자가 목록 모양으로 그려지는지**와, 표의 키보드 · 편집이 그 모양에서도
    // 그대로 도는지를 본다 — List 는 별도 컴포넌트가 아니다(F-04-04).
    // ⚠ 익스포트 절 **뒤**에 있다(표를 하나 더 만든다).
      const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
      const listDb = (await api('POST', '/databases', { name: `목록 ${Date.now()}` })).body.database
      const dsId = listDb.dataSourceId
      const tableViewId = listDb.defaultViewId
      const countProp = (await api('POST', `/data-sources/${dsId}/properties`, { name: '수량', type: 'number' })).body.property.id
      await api('POST', `/data-sources/${dsId}/properties`, { name: '완료', type: 'checkbox' })
      const titleProp = (await api('GET', `/views/${tableViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const addItem = async (title, count) =>
        (await api('POST', `/views/${tableViewId}/rows`, { cells: [
          { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
          ...(count === undefined ? [] : [{ propertyId: countProp, value: { type: 'number', number: count } }]),
        ] })).body.row.id
      await addItem('A 항목', 3)
      const rowB = await addItem('B 항목')

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${listDb.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
      await clickOn('[data-testid="db-view-add"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-add-list"]')`, 3000)
      await clickOn('[data-testid="db-view-add-list"]')
      check('★ "+ 목록 만들기" → 새 탭이 서고 같은 격자가 목록 모양으로 그려진다',
        await waitFor(`document.querySelector('[data-testid="db-table"]')?.dataset.variant === 'list'
            && document.querySelector('[data-testid="db-view-tab"][aria-current="page"]')?.dataset.viewType === 'list'`, 15000))
      check('★ 머리 행은 화면에 없다 — 컬럼 이름은 스크린 리더에 남고, 머리 메뉴 · 속성 추가는 없다',
        await evaluate(`(() => { const head = document.querySelector('[data-testid="db-table"] thead')
            const r = head.getBoundingClientRect()
            return r.width <= 1 && r.height <= 1 && head.textContent.includes('수량')
              && !document.querySelector('[data-testid="db-column-menu"]') && !document.querySelector('[data-testid="db-add-column"]') })()`))
      check('★ 제목은 왼쪽, 값이 있는 속성은 오른쪽 — 빈 속성은 자리를 차지하지 않고 체크박스는 남는다',
        await evaluate(`(() => {
            const cell = (k) => document.querySelector('td[data-cell="' + k + '"]')
            const box = (k) => cell(k).getBoundingClientRect()
            return box('0:0').x < box('0:1').x && cell('0:1').textContent === '3'
              && cell('1:1').dataset.collapsed === 'true' && box('1:1').width === 0
              && cell('1:2').dataset.collapsed === undefined && box('1:2').width > 0
          })()`),
        await evaluate(`JSON.stringify([...document.querySelectorAll('[data-testid="db-table"] tbody td')].map((td) => td.dataset.cell + ':' + (td.dataset.collapsed ?? '') + ':' + Math.round(td.getBoundingClientRect().width)))`))

      // ── 키보드: 표의 규칙 그대로 — 접혀 있던 빈 칸이 선다 ──
      await clickOn('td[data-cell="1:0"]')
      await key('ArrowRight')
      check('★ 키보드로 옮겨 가면 접혀 있던 빈 칸이 서고 무엇을 채우는 자리인지 말한다',
        await waitFor(`(() => { const td = document.querySelector('td[data-cell="1:1"]')
            return document.activeElement === td && td.dataset.collapsed === undefined && td.getBoundingClientRect().width > 0
              && td.querySelector('[data-testid="db-list-placeholder"]')?.textContent === '수량' })()`, 3000),
        await evaluate(`document.activeElement?.dataset?.cell ?? '(포커스 없음)'`))
      await key('Enter')
      await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 3000)
      await typeText('7')
      await key('Enter')
      check('★ 그 자리에서 값을 넣으면 배지가 된다 — 셀 편집이 표와 한 벌이다',
        (await waitFor(`document.querySelector('td[data-cell="1:1"]')?.textContent === '7'`, 5000))
          && (await poll(async () => ((await api('GET', `/views/${tableViewId}/rows`)).body.rows.find((r) => r.id === rowB)?.properties[countProp]?.number) === 7)))
      await clickOn('td[data-cell="0:0"]')
      check('다른 칸으로 옮겨도 값이 있는 칸은 남는다', await evaluate(`document.querySelector('td[data-cell="1:1"]')?.dataset.collapsed === undefined`))

      // ── 새 항목 ──
      await clickOn('[data-testid="db-add-row"]')
      await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 8000)
      await typeText('C 항목')
      await key('Enter')
      check('"+ 새로 만들기" 가 목록 끝에 항목을 더하고 제목을 바로 받는다',
        await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 3
            && document.querySelector('td[data-cell="2:0"]')?.textContent === 'C 항목'`, 8000))

      // ── 종류 바꾸기: list → 표 ──
      await clickOn('[data-testid="db-view-menu"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-type-table"]')`, 3000)
      await clickOn('[data-testid="db-view-type-table"]')
      check('★ 표로 바꾸면 같은 뷰가 머리 행 · 머리 메뉴와 함께 표로 그려진다',
        await waitFor(`document.querySelector('[data-testid="db-table"]')?.dataset.variant === 'table'
            && !!document.querySelector('[data-testid="db-column-menu"]')
            && document.querySelector('td[data-cell="1:1"]')?.textContent === '7'`, 10000))
    } catch (thrown) { await sectionThrew(thrown) } }
    if (sectionIf('목록 뷰의 넘친 배지 (LV-1 · F-04-04)')) { try {
    // 맞추기 규칙(뒤쪽부터 · `+N` 폭 · 제목 최소 폭 · keep)은 `list-layout.test.ts` 가 본다. 여기서는 **화면이 그 규칙을 따르는지** —
    // 좁은 폭에서 `+N` 이 서고, 보이는 배지가 행 안에 들고, 넓히면 줄고, 키보드로 숨은 칸에 가면 서고, `+N` 이 side peek 을 열고, 표에는 없다.
    // ⚠ 화면 폭을 바꾼다 — 절 끝(finally)에서 되돌린다.
      const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
      try {
        const db = (await api('POST', '/databases', { name: `넘친 배지 ${Date.now()}` })).body.database
        const viewId = db.defaultViewId
        const propIds = []
        for (let i = 1; i <= 8; i += 1) {
          propIds.push((await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: `속성${i}`, type: 'rich_text' })).body.property.id)
        }
        const titleProp = (await api('GET', `/views/${viewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
        const rowA = (await api('POST', `/views/${viewId}/rows`, { cells: [
          { propertyId: titleProp, value: { type: 'title', title: [textRun('넘치는 항목')] } },
          ...propIds.map((id, i) => ({ propertyId: id, value: { type: 'rich_text', rich_text: [textRun(`값${i + 1} ${'가나다라마바사'.repeat((i % 3) + 1)}`)] } })),
        ] })).body.row.id
        await api('POST', `/views/${viewId}/rows`, { cells: [
          { propertyId: titleProp, value: { type: 'title', title: [textRun('짧은 항목')] } },
          { propertyId: propIds[0], value: { type: 'rich_text', rich_text: [textRun('하나')] } },
        ] })

        await send('Emulation.setDeviceMetricsOverride', { width: 2600, height: 900, deviceScaleFactor: 1, mobile: false })
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
        await waitFor(`!!document.querySelector('[data-testid="db-table"] tbody tr')`, 15000)
        // 표 뷰(처음 뷰)에는 칩이 없다 — 폭을 줄여도
        await send('Emulation.setDeviceMetricsOverride', { width: 700, height: 900, deviceScaleFactor: 1, mobile: false })
        await sleep(300)
        check('★ 표 뷰에는 `+N` 이 없다 — 좁은 폭에서도 표 모양 그대로',
          await evaluate(`document.querySelector('[data-testid="db-table"]')?.dataset.variant === 'table' && !document.querySelector('[data-testid="db-list-more"]')`))
        await send('Emulation.setDeviceMetricsOverride', { width: 2600, height: 900, deviceScaleFactor: 1, mobile: false })

        await clickSelector('[data-testid="db-view-add"]')
        await waitFor(`!!document.querySelector('[data-testid="db-view-add-list"]')`, 3000)
        await clickSelector('[data-testid="db-view-add-list"]')
        await waitFor(`document.querySelector('[data-testid="db-table"]')?.dataset.variant === 'list'`, 15000)
        const rowSel = `tr[data-row-id="${rowA}"]`
        // 그 행의 숨은 배지 수 · 보이는 배지의 가장 오른쪽 · 칩 · 제목 폭 · 행 오른쪽
        const probe = `(() => {
            const tr = document.querySelector(${JSON.stringify(rowSel)})
            if (!tr) return null
            const badges = [...tr.querySelectorAll('td[data-list-badge]:not([data-collapsed])')]
            const hidden = badges.filter((td) => getComputedStyle(td).visibility === 'hidden')
            const shown = badges.filter((td) => getComputedStyle(td).visibility !== 'hidden')
            const chip = tr.querySelector('[data-testid="db-list-more"]')
            const row = tr.getBoundingClientRect()
            return {
              total: badges.length, hidden: hidden.length,
              chipText: chip ? chip.textContent.trim() : null,
              chipTitle: chip ? chip.getAttribute('title') : null,
              chipRight: chip ? chip.getBoundingClientRect().right : null,
              lastRight: shown.length ? Math.max(...shown.map((td) => td.getBoundingClientRect().right)) : 0,
              titleWidth: tr.querySelector('td[data-cell$=":0"]').getBoundingClientRect().width,
              rowRight: row.right,
            }
          })()`
        // ③ 먼저 — 넓은 폭의 기준값
        const wide = await evaluate(probe)
        await send('Emulation.setDeviceMetricsOverride', { width: 700, height: 900, deviceScaleFactor: 1, mobile: false })
        await waitFor(`!!document.querySelector('[data-testid="db-list-more"]')`, 5000)
        const narrow = await evaluate(probe)
        check('★ 좁은 폭에서 `+N` 이 서고 N 은 숨은 배지의 수와 같다 — 속성 이름들이 title 에 있다',
          narrow !== null && narrow.total === 8 && narrow.hidden >= 1 && narrow.chipText === `+${narrow.hidden}`
            && (narrow.chipTitle ?? '').includes('속성8'),
          JSON.stringify(narrow))
        check('★ 보이는 배지 · 칩은 행 안에 있고 제목은 최소 폭(192)을 지킨다',
          narrow !== null && narrow.lastRight <= narrow.rowRight + 1 && narrow.chipRight <= narrow.rowRight + 1 && narrow.titleWidth >= 191,
          JSON.stringify(narrow))
        check('★ 뒤쪽부터 숨는다 — 속성8 은 숨고 속성1 은 보인다',
          await evaluate(`(() => { const tr = document.querySelector(${JSON.stringify(rowSel)})
              const vis = (n) => getComputedStyle(tr.querySelector('td[data-property-id="' + n + '"]')).visibility
              return vis(${JSON.stringify(propIds[7])}) === 'hidden' && vis(${JSON.stringify(propIds[0])}) !== 'hidden' })()`))
        check('짧은 항목(배지 하나)에는 `+N` 이 없다',
          await evaluate(`(() => { const trs = [...document.querySelectorAll('[data-testid="db-table"] tbody tr')].filter((tr) => tr.dataset.rowId !== ${JSON.stringify(rowA)})
              return trs.length === 1 && !trs[0].querySelector('[data-testid="db-list-more"]') })()`))
        // 700px 에서는 제목 최소 폭이 있든 없든 숨는 배지 수가 같다(반사실이 지나갔다) — 그것이 갈리는 더 좁은 폭에서 한 번 더 잰다.
        // 최소 폭이 없으면 여기서 배지가 하나 더 남고 제목이 몇 px 로 줄어든다
        await send('Emulation.setDeviceMetricsOverride', { width: 480, height: 900, deviceScaleFactor: 1, mobile: false })
        await sleep(400)
        const narrower = await evaluate(probe)
        check('★ 더 좁은 폭(480)에서도 제목은 최소 폭을 지키고 배지 · 칩은 행 안에 있다',
          narrower !== null && narrower.titleWidth >= 191 && narrower.lastRight <= narrower.rowRight + 1 && (narrower.chipRight ?? 0) <= narrower.rowRight + 1,
          JSON.stringify(narrower))
        await send('Emulation.setDeviceMetricsOverride', { width: 700, height: 900, deviceScaleFactor: 1, mobile: false })
        await sleep(400)

        // ③ 넓히면 줄거나 사라진다
        await send('Emulation.setDeviceMetricsOverride', { width: 2600, height: 900, deviceScaleFactor: 1, mobile: false })
        await waitFor(`(() => { const tr = document.querySelector(${JSON.stringify(rowSel)}); return !!tr && tr.getBoundingClientRect().width > 1500 && tr.querySelectorAll('td[data-list-badge]:not([data-collapsed])').length === 8 && [...tr.querySelectorAll('td[data-list-badge]')].filter((td) => getComputedStyle(td).visibility === 'hidden').length < ${narrow?.hidden ?? 0} })()`, 5000)
        const wide2 = await evaluate(probe)
        check('★ 넓히면 `+N` 의 N 이 줄거나 칩이 사라진다', wide2 !== null && narrow !== null && wide2.hidden < narrow.hidden && (wide2.hidden === 0 ? wide2.chipText === null : wide2.chipText === `+${wide2.hidden}`),
          JSON.stringify({ wide, wide2, narrow }))

        // ④ 키보드로 숨은 칸에 옮겨 가면 그 칸이 선다
        await send('Emulation.setDeviceMetricsOverride', { width: 700, height: 900, deviceScaleFactor: 1, mobile: false })
        await waitFor(`!!document.querySelector('[data-testid="db-list-more"]')`, 5000)
        await clickSelector(`${rowSel} td[data-cell$=":0"]`)
        const hiddenCell = `td[data-property-id="${propIds[7]}"]`
        for (let i = 0; i < 8; i += 1) await key('ArrowRight')
        check('★ 키보드로 숨은 칸(속성8)에 옮겨 가면 그 칸이 화면에 서고 행 안에 든다',
          await waitFor(`(() => { const td = document.querySelector(${JSON.stringify(`${rowSel} ${hiddenCell}`)}); const tr = document.querySelector(${JSON.stringify(rowSel)})
              return !!td && document.activeElement === td && getComputedStyle(td).visibility !== 'hidden'
                && td.getBoundingClientRect().right <= tr.getBoundingClientRect().right + 1 })()`, 4000),
          JSON.stringify(await evaluate(probe)))
        await clickSelector(`${rowSel} td[data-cell$=":0"]`)
        check('다른 칸으로 옮기면 그 칸은 다시 숨는다',
          await waitFor(`getComputedStyle(document.querySelector(${JSON.stringify(`${rowSel} ${hiddenCell}`)})).visibility === 'hidden'`, 4000))

        // ⑤ `+N` 을 누르면 그 항목의 side peek 이 열린다
        for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('[data-testid="row-peek"]')`)); i += 1) {
          await clickSelector('[data-testid="db-list-more"]')
          await waitFor(`!!document.querySelector('[data-testid="row-peek"]')`, 2000)
        }
        check('★ `+N` 을 누르면 그 항목의 side peek 이 열린다',
          await waitFor(`new URLSearchParams(location.search).get('peek') === ${JSON.stringify(rowA)}
              && document.querySelector('[data-testid="row-peek"]')?.dataset.mode === 'side'
              && (document.querySelector('[data-testid="row-peek"] [data-testid="row-title"]')?.value ?? null) === '넘치는 항목'`, 8000),
          String(await evaluate('location.href')))
      } finally {
        await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      }
    } catch (thrown) { await sectionThrew(thrown) } }
    if (sectionIf('데이터베이스 relation 칸 (relation 5b-1 · F-03-10)')) { try {
    // 엣지 · 거울상 · 권한 · 제목 맵의 규칙은 `relation.db.test.ts` · `verify-schema` ⑮ 가 본다. 여기서는 화면이 그것을
    // **그리는지**를 본다 — 제목 칩 · 휴지통에 간 연결 · "더 보기"로 온 행의 제목 · 목록과 보드의 배지.
    // ⚠ 익스포트 절 **뒤**에 있다(표를 둘 더 만든다).
      const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
      const stamp = Date.now()
      const projects = (await api('POST', '/databases', { name: `프로젝트 ${stamp}` })).body.database
      const tasks = (await api('POST', '/databases', { name: `작업 ${stamp}` })).body.database
      const made = (await api('POST', `/data-sources/${tasks.dataSourceId}/relations`, {
        name: '프로젝트', targetDataSourceId: projects.dataSourceId, twoWay: { name: '작업들' },
      })).body
      const relId = made.property.id
      const rowIn = async (db, titleProp, title) =>
        (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
      const projectTitle = await titlePropertyOf(projects)
      const taskTitle = await titlePropertyOf(tasks)
      const alpha = await rowIn(projects, projectTitle, '알파')
      const beta = await rowIn(projects, projectTitle, '베타')
      const gone = await rowIn(projects, projectTitle, '버릴 것')
      const gamma = await rowIn(projects, projectTitle, '감마')
      const t1 = await rowIn(tasks, taskTitle, '작업 하나')
      const t2 = await rowIn(tasks, taskTitle, '작업 둘')
      const t3 = await rowIn(tasks, taskTitle, '작업 셋')
      await api('POST', `/rows/${t1}/relations/${relId}`, { add: [alpha, beta, gone] })
      await api('POST', `/rows/${t2}/relations/${relId}`, { add: [gamma] })
      await api('DELETE', `/rows/${gone}`)

      const chipsIn = (cell) => evaluate(`[...document.querySelectorAll('td[data-cell="${cell}"] [data-testid="db-relation-chip"]')].map((e) => e.textContent.replace('↗', '').trim())`)
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${tasks.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-table"] tbody tr')`, 15000)
      check('★ relation 컬럼이 표에 서고, 연결된 행의 제목이 칩으로 보인다 — 첫 화면에 함께 온다(서버 렌더)',
        (await evaluate(`document.querySelector('th[data-property-id="${relId}"]')?.textContent.includes('프로젝트')`))
          && same(await chipsIn('0:1'), ['알파', '베타']),
        JSON.stringify(await chipsIn('0:1')))
      check('★ 휴지통에 간 연결은 칩도 "볼 수 없는 연결"도 아니다 — 그냥 없다(복원하면 돌아온다)',
        await evaluate(`!document.querySelector('td[data-cell="0:1"] [data-testid="db-relation-hidden"]')
            && !document.querySelector('[data-testid="db-table"]').textContent.includes('버릴 것')`))
      check('연결이 없는 칸은 비어 있다', same(await chipsIn('2:1'), []))

      await waitHydrated('td[data-cell="0:1"]', 20000) // 살아나기 전의 누르기는 사라져 "한 번 더" 가 첫 누르기가 된다
      await clickOn('td[data-cell="0:1"]')
      await clickOn('td[data-cell="0:1"]')
      check('★ relation 칸을 한 번 더 누르면 행 고르기가 열린다 — 위에는 지금 연결(휴지통에 간 것은 없다), 포커스는 검색칸',
        (await waitFor(`document.querySelectorAll('[data-testid="db-relation-linked"]').length === 2`, 8000))
          && (await evaluate(`document.querySelector('td[data-editing]')?.dataset.cell === '0:1'
              && document.activeElement?.matches('[data-testid="db-relation-input"]')
              && !document.querySelector('[data-testid="db-relation-editor"]').textContent.includes('버릴 것')`)))
      await key('Escape')
      check('Esc 는 고르기를 닫고 칸에 선택을 남긴다',
        await waitFor(`!document.querySelector('[data-testid="db-relation-editor"]') && document.activeElement?.dataset?.cell === '0:1'`, 3000))

      await clickOn('[data-testid="db-filter-button"]')
      await waitFor(`!!document.querySelector('[data-testid="db-filter-panel"]')`, 3000)
      await clickOn('[data-testid="db-filter-add"]')
      check('★ 필터 패널의 속성 목록에 relation 이 선다 — 사이드카가 아니라 relation_edge 로 거른다(10n-44 · 전에는 없었다)',
        await waitFor(`(() => { const s = document.querySelector('select[aria-label="필터 속성"]')
            return !!s && [...s.options].some((o) => o.textContent === '프로젝트') })()`, 5000))
      await clickOn('[data-testid="db-filter-remove"]')
      await clickOn('[data-testid="db-filter-button"]')

      // ── "더 보기"로 온 행의 제목은 그때 받는다 ──
      await api('PATCH', `/views/${tasks.defaultViewId}`, { loadLimit: 1 })
      await send('Page.reload')
      await waitFor(`!!document.querySelector('[data-testid="db-load-more"]')`, 15000)
      check('첫 화면에는 한 행뿐이다 — 감마의 제목은 아직 화면에 없다',
        (await evaluate(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length`)) === 1
          && !(await evaluate(`document.documentElement.outerHTML.includes('감마')`)))
      await clickOn('[data-testid="db-load-more"]')
      check('★ "더 보기"로 온 행의 제목은 그때 받아 칩이 선다 — 캐시의 id 로 직접 읽지 않는다',
        await waitFor(`[...document.querySelectorAll('td[data-cell="1:1"] [data-testid="db-relation-chip"]')].map((e) => e.textContent.replace('↗', '').trim()).join() === '감마'`, 8000),
        JSON.stringify(await chipsIn('1:1')))
      await api('PATCH', `/views/${tasks.defaultViewId}`, { loadLimit: 50 })

      // ── 반대쪽 표: 거울상이 칸에 보인다 ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${projects.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-table"] tbody tr')`, 15000)
      check('★ 양방향 — 프로젝트 표의 "작업들" 칸에 그 작업이 보인다(한쪽에서만 연결했다)',
        (await evaluate(`document.querySelector('th[data-property-id="${made.syncedPropertyId}"]')?.textContent.includes('작업들')`))
          && same(await chipsIn('0:1'), ['작업 하나']) && same(await chipsIn('2:1'), ['작업 둘']),
        `${JSON.stringify(await chipsIn('0:1'))} · ${JSON.stringify(await chipsIn('2:1'))}`)

      // ── 목록 · 보드의 배지 ──
      const listView = (await api('POST', `/databases/${tasks.id}/views`, { type: 'list', name: '목록' })).body.view
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${tasks.id}?v=${listView.id}` })
      await waitFor(`document.querySelector('[data-testid="db-table"]')?.dataset.variant === 'list'`, 15000)
      check('★ 목록에서도 칩이 서고, 연결이 없는 칸은 접힌다',
        same(await chipsIn('0:1'), ['알파', '베타'])
          && (await evaluate(`document.querySelector('td[data-cell="2:1"]')?.dataset.collapsed === 'true'`)),
        JSON.stringify(await chipsIn('0:1')))

      await api('POST', `/data-sources/${tasks.dataSourceId}/properties`, { name: '상태', type: 'status' })
      const boardView = (await api('POST', `/databases/${tasks.id}/views`, { type: 'board', name: '보드' })).body.view
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${tasks.id}?v=${boardView.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-board-card"]')`, 15000)
      check('★ 보드 카드의 배지에도 제목 칩이 선다',
        same(await evaluate(`[...document.querySelectorAll('[data-row-id="${t1}"] [data-testid="db-relation-chip"]')].map((e) => e.textContent.replace('↗', '').trim())`), ['알파', '베타'])
          && (await evaluate(`document.querySelectorAll('[data-row-id="${t3}"] [data-testid="db-relation-chip"]').length`)) === 0)
    } catch (thrown) { await sectionThrew(thrown) } }
    if (sectionIf('데이터베이스 relation 고르기 (relation 5b-2 · F-03-10)')) { try {
    // 후보 검색의 규칙(이미 연결된 행 제외 · LIKE 글자 그대로 · 권한)은 `relation.db.test.ts` ⑩ 이 본다. 여기서는 사람이
    // 하는 순서를 본다 — 속성 추가 폼에서 관계형을 만들고, 칸에서 찾아 고르고, × 로 빼고, 반대쪽 표에서 본다.
    // ⚠ 익스포트 절 **뒤**에 있다(표를 둘 더 만든다).
      const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
      const stamp = Date.now()
      const customers = (await api('POST', '/databases', { name: `고객 ${stamp}` })).body.database
      const orders = (await api('POST', '/databases', { name: `주문 ${stamp}` })).body.database
      const rowIn = async (db, titleProp, title) =>
        (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
      const customerTitle = await titlePropertyOf(customers)
      const orderTitle = await titlePropertyOf(orders)
      for (const name of ['가나상사', '가나다라', '100%_할인', '다른 곳']) await rowIn(customers, customerTitle, name)
      const o1 = await rowIn(orders, orderTitle, '주문 1')
      await rowIn(orders, orderTitle, '주문 2')

      const chipsIn = (cell) => evaluate(`[...document.querySelectorAll('td[data-cell="${cell}"] [data-testid="db-relation-chip"]')].map((e) => e.textContent.replace('↗', '').trim())`)
      const candidates = () => evaluate(`[...document.querySelectorAll('[data-testid="db-relation-candidate"]')].map((e) => e.textContent.trim())`)
      const linked = () => evaluate(`[...document.querySelectorAll('[data-testid="db-relation-linked"] > span')].map((e) => e.textContent.replace('↗', '').trim())`)
      const candidatesAre = (expected, ms = 8000) =>
        waitFor(`JSON.stringify([...document.querySelectorAll('[data-testid="db-relation-candidate"]')].map((e) => e.textContent.trim())) === ${JSON.stringify(JSON.stringify(expected))}`, ms)
      const chipsAre = (cell, expected, ms = 8000) =>
        waitFor(`JSON.stringify([...document.querySelectorAll('td[data-cell="${cell}"] [data-testid="db-relation-chip"]')].map((e) => e.textContent.replace('↗', '').trim())) === ${JSON.stringify(JSON.stringify(expected))}`, ms)
      const openEditor = async (cell) => {
        await clickOn(`td[data-cell="${cell}"]`)
        await clickOn(`td[data-cell="${cell}"]`)
        return waitFor(`document.activeElement?.matches('[data-testid="db-relation-input"]')`, 8000)
      }
      const search = async (text) => {
        await evaluate(`document.querySelector('[data-testid="db-relation-input"]').select()`)
        await typeText(text)
      }

      // ── 속성 추가 폼에서 관계형을 만든다 ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${orders.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-table"] tbody tr')`, 15000)
      await waitHydrated('[data-testid="db-add-column"]') // 서버가 그린 단추 — React 가 붙기 전의 클릭은 버려진다(10n-11)
      await clickOn('[data-testid="db-add-column"]')
      await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
      await typeText('고객')
      await setSelect('select[aria-label="속성 유형"]', 'relation')
      await waitHydrated('[data-testid="db-relation-target-search"]', 15000)
      await searchRelationTarget(String(stamp)) // 이름으로 찾아 본다 — 목록은 200 개까지만 담는다(FX-13)
      check('★ 유형에서 "관계형"을 고르면 볼 수 있는 데이터베이스가 대상 목록에 선다 — 이 표는 "(이 표)"로 짚는다',
        await waitFor(`(() => { const s = document.querySelector('[data-testid="db-relation-target"]')
            if (!s || s.disabled) return false
            const texts = [...s.options].map((o) => o.textContent)
            return texts.includes(${JSON.stringify(`고객 ${stamp}`)}) && texts.includes(${JSON.stringify(`주문 ${stamp} (이 표)`)}) })()`, 8000))
      const pickedCustomers = await pickRelationTarget(`고객 ${stamp}`, customers.dataSourceId)
      if (!pickedCustomers.ok) console.log(`    · FX-13 고객 표 고르기가 들지 않았다 — ${pickedCustomers.shape}`)
      await clickOn('[data-testid="db-relation-twoway"]')
      check('"반대쪽에도 표시"를 켜면 역방향 이름을 받는다 — 기본값은 이 표의 이름이다',
        await waitFor(`document.querySelector('[data-testid="db-relation-inverse-name"]')?.value === ${JSON.stringify(`주문 ${stamp}`)}`, 3000))
      const clip = await unclipped('[data-testid="db-add-column-form"]')
      check('관계형 폼(칸이 셋 더 있다)이 잘리지 않는다', clip.ok, clip.detail)
      await clickOn('[data-testid="db-add-column-form"] button[type="submit"]')
      check('★ 만들면 새로고침 없이 relation 컬럼이 머리에 선다',
        (await waitFor(`!document.querySelector('[data-testid="db-add-column-form"]')`, 8000))
          && (await waitFor(`[...document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]')].map((th) => th.textContent).some((t) => t.includes('고객') && t.includes('관계형'))`, 5000)))
      const relId = await evaluate(`[...document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]')][1]?.dataset.propertyId ?? null`)

      // ── 찾아서 고른다 ──
      check('★ 방금 만든 컬럼의 칸을 바로 열 수 있다 — 후보는 대상 표의 행 전부, 표의 순서대로',
        (await openEditor('0:1')) && (await candidatesAre(['가나상사', '가나다라', '100%_할인', '다른 곳'])),
        JSON.stringify(await candidates()))
      const popClip = await unclipped('[data-testid="db-relation-editor"]')
      check('행 고르기 팝오버가 잘리지 않는다', popClip.ok, popClip.detail)
      await clickOn('td[data-cell="0:1"]')
      check('★ 열린 채로 칸을 또 눌러도 포커스는 검색칸에 남는다 — 칸이 가져가면 고르려던 Enter 가 아래 칸으로 내려간다',
        await evaluate(`document.activeElement?.matches('[data-testid="db-relation-input"]') && !!document.querySelector('[data-testid="db-relation-editor"]')`))

      await search('가나')
      check('★ 글자를 치면 제목으로 좁혀진다', await candidatesAre(['가나상사', '가나다라']), JSON.stringify(await candidates()))
      await key('ArrowDown')
      await key('Enter')
      check('★ ↓ · Enter 로 고르면 그 자리에서 저장되고 칩이 선다 — 표의 Enter(아래 칸으로)가 아니다',
        (await chipsAre('0:1', ['가나다라']))
          && (await evaluate(`document.querySelector('td[data-editing]')?.dataset.cell === '0:1'`)),
        JSON.stringify(await chipsIn('0:1')))
      check('★ 고른 행은 위(지금 연결)로 가고 후보에서 빠진다 — 팝오버는 열려 있다(여러 개를 고른다)',
        same(await linked(), ['가나다라']) && (await candidatesAre(['가나상사']))
          && (await evaluate(`document.activeElement?.matches('[data-testid="db-relation-input"]')`)),
        `${JSON.stringify(await linked())} · ${JSON.stringify(await candidates())}`)

      await clickOn('[data-testid="db-relation-candidate"]')
      check('★ 눌러서 고른다 — 팝오버가 닫히지 않는다(mousedown 이 포커스를 빼앗지 않는다)',
        (await chipsAre('0:1', ['가나다라', '가나상사']))
          && (await evaluate(`!!document.querySelector('[data-testid="db-relation-editor"]')`)),
        JSON.stringify(await chipsIn('0:1')))
      const stored = (await api('GET', `/rows/${o1}/relations/${relId}`)).body
      check('서버에 엣지 둘이 있다', stored?.items?.length === 2, JSON.stringify(stored?.items?.map((i) => i.title)))

      await search('%')
      check('★ "%" 는 글자다 — 전부가 아니라 "100%_할인" 하나만 나온다', await candidatesAre(['100%_할인']), JSON.stringify(await candidates()))

      // ── × 로 뺀다 ──
      await search('가나')
      await candidatesAre([])
      await clickOn('[data-testid="db-relation-unlink"]')
      check('★ × 는 그 연결 하나만 뺀다 — 칩이 줄고, 뺀 행은 다시 후보다',
        (await chipsAre('0:1', ['가나상사'])) && (await candidatesAre(['가나다라'])) && same(await linked(), ['가나상사']),
        `${JSON.stringify(await chipsIn('0:1'))} · ${JSON.stringify(await candidates())}`)
      await key('Escape')
      check('Esc 로 닫으면 칸에 선택이 남는다',
        await waitFor(`!document.querySelector('[data-testid="db-relation-editor"]') && document.activeElement?.dataset?.cell === '0:1'`, 3000))

      // ── 반대쪽 표 ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${customers.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-table"] tbody tr')`, 15000)
      check('★ 양방향 — 고객 표에 역방향 컬럼이 생겼고, "가나상사" 칸에 그 주문이 보인다',
        (await evaluate(`[...document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]')][1]?.textContent.includes(${JSON.stringify(`주문 ${stamp}`)})`))
          && same(await chipsIn('0:1'), ['주문 1']) && same(await chipsIn('1:1'), []),
        `${JSON.stringify(await chipsIn('0:1'))} · ${JSON.stringify(await chipsIn('1:1'))}`)
      await openEditor('1:1')
      await candidatesAre(['주문 1', '주문 2'])
      await search('주문 2')
      await candidatesAre(['주문 2'])
      await key('Enter')
      await chipsAre('1:1', ['주문 2'])
      await key('Escape')
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${orders.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-table"] tbody tr')`, 15000)
      check('★ 반대쪽에서 고른 연결이 이쪽 칸에 선다 — "주문 2" 의 고객이 "가나다라"',
        same(await chipsIn('1:1'), ['가나다라']) && same(await chipsIn('0:1'), ['가나상사']),
        `${JSON.stringify(await chipsIn('0:1'))} · ${JSON.stringify(await chipsIn('1:1'))}`)

      // ── 하나만 연결 ──
      await waitHydrated('[data-testid="db-add-column"]') // 서버가 그린 단추 — React 가 붙기 전의 클릭은 버려진다(10n-11)
      await clickOn('[data-testid="db-add-column"]')
      await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
      await typeText('담당 고객')
      await setSelect('select[aria-label="속성 유형"]', 'relation')
      await waitHydrated('[data-testid="db-relation-target-search"]', 15000)
      const pickedAgain = await pickRelationTarget(`고객 ${stamp}`, customers.dataSourceId)
      if (!pickedAgain.ok) console.log(`    · FX-13 고객 표 고르기가 들지 않았다(하나만 연결) — ${pickedAgain.shape}`)
      await clickOn('[data-testid="db-relation-limit-one"]')
      await clickOn('[data-testid="db-add-column-form"] button[type="submit"]')
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]').length === 3`, 8000)
      await openEditor('0:2')
      await candidatesAre(['가나상사', '가나다라', '100%_할인', '다른 곳'])
      await clickOn('[data-testid="db-relation-candidate"]')
      check('★ "하나만 연결" 칸은 고르는 즉시 닫힌다 — 더 고를 것이 없다',
        (await chipsAre('0:2', ['가나상사']))
          && (await waitFor(`!document.querySelector('[data-testid="db-relation-editor"]') && document.activeElement?.dataset?.cell === '0:2'`, 3000)),
        `${JSON.stringify(await chipsIn('0:2'))} · 편집기 ${await evaluate(`!!document.querySelector('[data-testid="db-relation-editor"]')`)} · 포커스 ${await evaluate(`document.activeElement?.dataset?.cell ?? document.activeElement?.tagName`)}`)
      await openEditor('0:2')
      await search('다른')
      await candidatesAre(['다른 곳'])
      await key('Enter')
      check('★ 다시 고르면 **바뀐다** — 둘이 되지 않는다',
        await chipsAre('0:2', ['다른 곳']), JSON.stringify(await chipsIn('0:2')))
    } catch (thrown) { await sectionThrew(thrown) } }

    if (sectionIf('데이터베이스 rollup — 서버 (rollup 5c-1 · F-03-11)')) { try {
    // 집계 함수 · 권한 · 끊긴 설정의 규칙은 `rollup-functions.test.ts` · `rollup.db.test.ts` 가 본다. 화면은 5c-2 가 붙인다 —
    // 여기서는 빌드된 앱에서 라우트 둘이 실제로 답하는지, 그리고 **rollup 속성이 있어도 표가 열리는지**를 본다.
    // ⚠ 익스포트 절 **뒤**에 있다(표를 둘 더 만든다).
      const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
      const stamp = Date.now()
      const projects = (await api('POST', '/databases', { name: `롤업 프로젝트 ${stamp}` })).body.database
      const tasks = (await api('POST', '/databases', { name: `롤업 작업 ${stamp}` })).body.database
      const hours = (await api('POST', `/data-sources/${tasks.dataSourceId}/properties`, { name: '시간', type: 'number' })).body.property.id
      const made = (await api('POST', `/data-sources/${tasks.dataSourceId}/relations`, {
        name: '프로젝트', targetDataSourceId: projects.dataSourceId, twoWay: { name: '작업들' },
      })).body
      const projectTitle = await titlePropertyOf(projects)
      const taskTitle = await titlePropertyOf(tasks)
      const rowIn = async (db, cells) => (await api('POST', `/views/${db.defaultViewId}/rows`, { cells })).body.row.id
      const titled = (propertyId, title) => ({ propertyId, value: { type: 'title', title: [textRun(title)] } })
      const p1 = await rowIn(projects, [titled(projectTitle, '프로젝트 하나')])
      const p2 = await rowIn(projects, [titled(projectTitle, '빈 프로젝트')])
      const t1 = await rowIn(tasks, [titled(taskTitle, '설계'), { propertyId: hours, value: { type: 'number', number: 3 } }])
      const t2 = await rowIn(tasks, [titled(taskTitle, '구현'), { propertyId: hours, value: { type: 'number', number: 4.5 } }])
      const t3 = await rowIn(tasks, [titled(taskTitle, '시간 없음')])
      await api('POST', `/rows/${p1}/relations/${made.syncedPropertyId}`, { add: [t1, t2, t3] })

      const rollupOf = (name, fn, extra = {}) =>
        api('POST', `/data-sources/${projects.dataSourceId}/rollups`, {
          name, relationPropertyId: made.syncedPropertyId, targetPropertyId: hours, function: fn, ...extra,
        })
      // 거부되는 것을 먼저 보낸다 — 그 뒤에 성공한 요청의 스키마에 그 이름들이 없어야 한다.
      const mismatch = await rollupOf('틀린 함수', 'percent_checked')
      const foreign = await rollupOf('남의 relation', 'sum', { relationPropertyId: made.property.id })
      const sum = await rollupOf('총 시간', 'sum')
      const average = await rollupOf('평균 시간', 'average')
      check('★ rollup 속성을 만든다 — 스키마에 `rollup` 타입으로 서고 config 는 relation · 대상 · 함수다',
        sum.status === 201 && sum.body?.property?.type === 'rollup'
          && sum.body.property.config.relation_property_id === made.syncedPropertyId
          && sum.body.property.config.target_property_id === hours && sum.body.property.config.function === 'sum',
        JSON.stringify(sum.body?.property ?? sum.body))

      check('★ 맞지 않는 함수 · 이 표의 것이 아닌 relation 은 거부한다 — 아무것도 생기지 않는다',
        mismatch.status === 400 && mismatch.body?.error === 'invalid_config'
          && foreign.status === 400 && foreign.body?.error === 'invalid_target'
          && average.body?.schema?.properties?.map((p) => p.name).join() === ['이름', '작업들', '총 시간', '평균 시간'].join(),
        `${mismatch.status} ${JSON.stringify(mismatch.body)} · ${foreign.status} ${JSON.stringify(foreign.body)} · ${average.body?.schema?.properties?.map((p) => p.name).join()}`)

      const values = await api('POST', `/data-sources/${projects.dataSourceId}/rollup-values`, { rowIds: [p1, p2] })
      const cellOf = (rowId, property) => values.body?.values?.[rowId]?.[property.body.property.id]
      check('★ 값은 읽을 때 계산된다 — 합 7.5 · 평균 3.75(시간이 없는 작업은 분모에 들지 않는다)',
        values.status === 200 && cellOf(p1, sum)?.result?.number === 7.5 && cellOf(p1, average)?.result?.number === 3.75
          && cellOf(p1, sum)?.hidden === 0,
        JSON.stringify(values.body?.values?.[p1]))
      check('★ 연결이 없는 행 — 합은 0 이고 평균은 **없음**이다(0 이 아니다)',
        cellOf(p2, sum)?.result?.number === 0 && cellOf(p2, average)?.result?.number === null,
        JSON.stringify(values.body?.values?.[p2]))

      const written = await api('PATCH', `/rows/${p1}`, { cells: [{ propertyId: sum.body.property.id, value: { type: 'number', number: 99 } }] })
      check('rollup 칸에는 쓸 수 없다 — 읽기 전용이다', written.status >= 400 && written.status < 500, `${written.status} ${JSON.stringify(written.body)}`)

      // ── 화면 (5c-2) ──
      const rollupIn = (cell) => evaluate(`document.querySelector('td[data-cell="${cell}"] [data-testid="db-rollup-value"]')?.textContent.trim() ?? null`)
      const rollupIs = (cell, expected, ms = 8000) =>
        waitFor(`(document.querySelector('td[data-cell="${cell}"] [data-testid="db-rollup-value"]')?.textContent.trim() ?? null) === ${JSON.stringify(expected)}`, ms)

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${projects.id}` })
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 2`, 15000)
      const heads = () => evaluate(`[...document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]')].map((th) => th.textContent)`)
      check('★ rollup 컬럼이 표에 서고 머리가 "롤업"이라고 말한다',
        (await heads()).filter((t) => t.includes('총 시간') && t.includes('롤업')).length === 1,
        JSON.stringify(await heads()))
      check('★ 값은 첫 화면에 함께 온다(서버 렌더가 계산한다) — 합 7.5 · 평균 3.75',
        (await rollupIn('0:2')) === '7.5' && (await rollupIn('0:3')) === '3.75',
        `${await rollupIn('0:2')} · ${await rollupIn('0:3')}`)
      check('★ 연결이 없는 행 — 합은 **0 을 그리고** 평균은 **빈 칸**이다(0 이 아니다)',
        (await rollupIn('1:2')) === '0' && (await rollupIn('1:3')) === null,
        `${await rollupIn('1:2')} · ${await rollupIn('1:3')}`)

      await clickOn('td[data-cell="0:2"]')
      await clickOn('td[data-cell="0:2"]')
      check('★ rollup 칸은 읽기 전용이다 — 두 번 눌러도 편집기가 열리지 않는다',
        (await evaluate(`document.querySelector('td[data-cell="0:2"]')?.getAttribute('aria-readonly') === 'true'`))
          && !(await evaluate(`!!document.querySelector('td[data-editing]') || !!document.querySelector('[data-testid="db-cell-input"]')`)))

      // ── 속성 추가 폼의 "롤업" — 관계 → 속성 → 계산 ──
      await clickOn('[data-testid="db-add-column"]')
      await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
      await typeText('작업 수')
      await setSelect('select[aria-label="속성 유형"]', 'rollup')
      check('★ "롤업"을 고르면 3단이 뜬다 — 관계(이 표의 관계형) · 모을 속성(대상 표의 것) · 계산',
        await waitFor(`(() => {
            const rel = document.querySelector('[data-testid="db-rollup-relation"]')
            const target = document.querySelector('[data-testid="db-rollup-target"]')
            const fn = document.querySelector('[data-testid="db-rollup-function"]')
            if (!rel || !target || !fn || target.disabled) return false
            return [...rel.options].some((o) => o.textContent === '작업들')
              && [...target.options].map((o) => o.textContent).join() === '이름,시간'
              && [...fn.options].some((o) => o.textContent === '개수')
          })()`, 8000),
        await evaluate(`[...(document.querySelector('[data-testid="db-rollup-target"]')?.options ?? [])].map((o) => o.textContent).join()`))
      check('★ 계산 목록은 **모을 속성의 타입**이 정한다 — 글에는 합계가 없다',
        await evaluate(`(() => {
            const fn = document.querySelector('[data-testid="db-rollup-function"]')
            return !!fn && ![...fn.options].some((o) => o.textContent === '합계')
          })()`))
      await setSelect('[data-testid="db-rollup-function"]', 'count')
      await clickOn('[data-testid="db-add-column-form"] button[type="submit"]')
      check('★ 만들면 새로고침 없이 컬럼이 서고 **값까지 채워진다** — 이미 불러온 행의 새 칸도 받는다',
        (await waitFor(`!document.querySelector('[data-testid="db-add-column-form"]')`, 8000))
          && (await rollupIs('0:4', '3')) && (await rollupIs('1:4', '0')),
        `${await rollupIn('0:4')} · ${await rollupIn('1:4')}`)

      // ── relation 을 고치면 그 행의 rollup 을 다시 묻는다 ──
      await clickOn('td[data-cell="1:1"]')
      await clickOn('td[data-cell="1:1"]')
      // ★ 후보는 팝오버가 열린 **뒤에** 온다 — 기다리지 않고 누르면 아무것도 고르지 않는다(처음에 그렇게 썼다가
      //   이 절과 다음 절이 함께 틀렸다). 고른 뒤의 값을 보는 검사이므로 여기서 눌린 것까지 같이 본다.
      const picked =
        (await waitFor(`document.querySelectorAll('[data-testid="db-relation-candidate"]').length > 0`, 8000)) &&
        (await clickOn('[data-testid="db-relation-candidate"]'))
      check('★ 연결을 더하면 **그 행의 rollup 이 다시 계산된다** — 값은 연결을 타고 나온다',
        picked && (await rollupIs('1:4', '1')) && (await rollupIs('1:2', '3')),
        `고름=${picked} · ${await rollupIn('1:4')} · ${await rollupIn('1:2')}`)
      await key('Escape')

      // ── 설정이 끊기면 말한다 ──
      await api('DELETE', `/data-sources/${tasks.dataSourceId}/properties/${hours}`)
      await send('Page.reload')
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 2`, 15000)
      check('★ 대상 속성이 지워지면 "설정이 끊겼습니다" — 조용히 비워 두지 않는다. 컬럼은 남는다(복원하면 돌아온다)',
        (await evaluate(`document.querySelector('td[data-cell="0:2"] [data-testid="db-rollup-broken"]')?.textContent.trim() === '설정이 끊겼습니다'`))
          && (await rollupIn('0:4')) === '3',
        await evaluate(`document.querySelector('td[data-cell="0:2"]')?.textContent`))

      // ── rollup 컬럼이 **없던** 표에 첫 컬럼을 만든다 ──
      // 마운트 때 rollup 이 없으면 서버는 아무것도 계산하지 않았다. 그 자리를 "이미 물었다"로 적어 두면 첫 컬럼의
      // 칸이 영영 빈 채로 남는다(`use-rollup-values.ts` 머리말) — 이 절이 그것을 본다.
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${tasks.id}` })
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 3`, 15000)
      await waitHydrated('[data-testid="db-add-column"]') // 서버가 그린 단추 — React 가 붙기 전의 클릭은 버려진다(10n-11)
      await clickOn('[data-testid="db-add-column"]')
      await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
      await typeText('프로젝트 수')
      await setSelect('select[aria-label="속성 유형"]', 'rollup')
      await waitFor(`document.querySelector('[data-testid="db-rollup-target"]')?.disabled === false`, 8000)
      await setSelect('[data-testid="db-rollup-function"]', 'count')
      await clickOn('[data-testid="db-add-column-form"] button[type="submit"]')
      check('★ rollup 컬럼이 **없던** 표에 첫 컬럼을 만들어도 값이 온다 — 이미 불러온 행 전부를 다시 묻는다',
        (await waitFor(`!document.querySelector('[data-testid="db-add-column-form"]')`, 8000))
          && (await rollupIs('0:2', '2')) && (await rollupIs('1:2', '1')),
        `${await rollupIn('0:2')} · ${await rollupIn('1:2')}`)

      // ── 관계형이 없는 표 ──
      const plain = (await api('POST', '/databases', { name: `롤업 없음 ${stamp}` })).body.database
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${plain.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-add-column"]')`, 15000)
      await waitHydrated('[data-testid="db-add-column"]') // 서버가 그린 단추 — React 가 붙기 전의 클릭은 버려진다(10n-11)
      await clickOn('[data-testid="db-add-column"]')
      await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
      await setSelect('select[aria-label="속성 유형"]', 'rollup')
      check('관계형 속성이 없는 표에서는 만들 수 없다고 말한다 — 롤업은 관계 위에서만 선다',
        await waitFor(`!!document.querySelector('[data-testid="db-rollup-no-relation"]')
            && !document.querySelector('[data-testid="db-rollup-relation"]')`, 5000))
      await key('Escape')
    } catch (thrown) { await sectionThrew(thrown) } }

    if (sectionIf('데이터베이스 템플릿 — 서버 (템플릿 6c-1 · 6c-2 · F-08-02 · F-08-03)')) { try {
    // 권한 · 상한 · 기본 지정의 규칙은 `template.db.test.ts` 가 본다. 여기서는 빌드된 앱에서 라우트가 실제로 답하는지,
    // 그리고 **불변식 R1 이 화면까지 지켜지는지** — 템플릿을 만들어도 표에 행이 늘지 않는지 — 를 본다.
    // ⚠ 익스포트 절 **뒤**에 있다(표를 하나 더 만든다).
      const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
      const stamp = Date.now()
      const db = (await api('POST', '/databases', { name: `템플릿 표 ${stamp}` })).body.database
      const titleId = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      await api('POST', `/views/${db.defaultViewId}/rows`, {
        cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('보통 행')] } }],
      })

      const made = await api('POST', `/data-sources/${db.dataSourceId}/templates`, { title: '주간 회의' })
      check('★ 템플릿을 만든다 — 라우트가 201 과 그 이름을 준다',
        made.status === 201 && made.body?.template?.title === '주간 회의',
        `${made.status} ${JSON.stringify(made.body)}`)

      const listed = await api('GET', `/data-sources/${db.dataSourceId}/templates`)
      const rows = await api('GET', `/views/${db.defaultViewId}/rows`)
      check('★ 불변식 R1 — 템플릿은 템플릿 목록에만 있고 행 목록에는 없다',
        listed.body?.templates?.map((t) => t.title).join() === '주간 회의'
          && rows.body?.rows?.length === 1 && rows.body.rows[0].title === '보통 행',
        `${JSON.stringify(listed.body?.templates)} · ${JSON.stringify(rows.body?.rows?.map((r) => r.title))}`)

      const templateId = made.body.template.id
      const badDefault = await api('PATCH', `/views/${db.defaultViewId}`, { defaultTemplateId: rows.body.rows[0].id })
      const setDefault = await api('PATCH', `/views/${db.defaultViewId}`, { defaultTemplateId: templateId })
      check('★ 기본 템플릿은 템플릿만 가리킨다 — 일반 행은 400 이고 템플릿은 붙는다',
        badDefault.status === 400 && badDefault.body?.error === 'invalid_template'
          && setDefault.status === 200 && setDefault.body?.view?.defaultTemplateId === templateId,
        `${badDefault.status} ${JSON.stringify(badDefault.body)} · ${JSON.stringify(setDefault.body?.view?.defaultTemplateId)}`)

      // 화면은 6c-2 가 붙인다. 지금 보는 것은 **템플릿이 있어도 표가 그대로 열리는가** 하나다 —
      // 새 컬럼 · 새 행 종류가 생길 때마다 표가 열리지 않던 일이 여러 번 있었다.
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      check('★ 템플릿이 있어도 표는 열리고 행은 하나다 — 템플릿이 섞여 보이지 않는다',
        await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 1`, 15000),
        await evaluate(`[...document.querySelectorAll('[data-testid="db-table"] tbody tr')].map((tr) => tr.textContent).join(' | ')`))

      const template2 = await api('POST', `/data-sources/${db.dataSourceId}/templates`, { title: '점검 항목' })
      const priority = await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '중요도', type: 'number' })
      const priorityId = priority.body.property.id
      await api('PATCH', `/rows/${template2.body.template.id}`, {
        cells: [{ propertyId: priorityId, value: { type: 'number', number: 7 } }],
      })

      const fromTemplate = await api('POST', `/views/${db.defaultViewId}/rows`, {
        templateId: template2.body.template.id,
      })
      check('★ 템플릿으로 행을 만든다 — 제목과 셀이 따라오고 꼬리표는 붙지 않는다',
        fromTemplate.status === 201 && fromTemplate.body?.row?.title === '점검 항목'
          && fromTemplate.body.row.properties?.[priorityId]?.number === 7
          && fromTemplate.body.skippedPages === 0 && fromTemplate.body.skippedLinks === 0,
        `${fromTemplate.status} ${JSON.stringify(fromTemplate.body)}`)

      const overridden = await api('POST', `/views/${db.defaultViewId}/rows`, {
        templateId: template2.body.template.id,
        cells: [{ propertyId: priorityId, value: { type: 'number', number: 1 } }],
      })
      check('★ 보내 준 셀이 템플릿의 값을 덮는다 — 보드 열의 값이 이긴다',
        overridden.body?.row?.properties?.[priorityId]?.number === 1,
        JSON.stringify(overridden.body?.row?.properties))

      const notATemplate = await api('POST', `/views/${db.defaultViewId}/rows`, { templateId: rows.body.rows[0].id })
      check('일반 행 id 로는 만들 수 없다 — 템플릿만 원본이 된다',
        notATemplate.status === 404, `${notATemplate.status} ${JSON.stringify(notATemplate.body)}`)

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      check('★ 템플릿으로 만든 행은 표에 선다 — 보통 행 1 + 템플릿에서 2',
        await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 3`, 15000),
        await evaluate(`[...document.querySelectorAll('[data-testid="db-table"] tbody tr')].map((tr) => tr.textContent).join(' | ')`))

      const removed = await api('DELETE', `/templates/${templateId}`)
      const afterDelete = await api('GET', `/data-sources/${db.dataSourceId}/templates`)
      const view = await api('GET', `/views/${db.defaultViewId}`)
      check('★ 템플릿을 버리면 목록에서 빠지고 기본 지정도 빈 페이지로 돌아간다',
        removed.status === 200
          && afterDelete.body?.templates?.map((t) => t.title).join() === '점검 항목'
          && view.body?.view?.defaultTemplateId === null,
        `${removed.status} ${JSON.stringify(afterDelete.body)} · ${JSON.stringify(view.body?.view?.defaultTemplateId)}`)

      const asRow = await api('DELETE', `/rows/${templateId}`)
      check('행 라우트로는 템플릿을 버릴 수 없다 — 템플릿의 길은 하나다',
        asRow.status === 404, `${asRow.status} ${JSON.stringify(asRow.body)}`)
    } catch (thrown) { await sectionThrew(thrown) } }

    if (sectionIf('데이터베이스 템플릿 — 화면 (템플릿 6c-3 · F-08-02)')) { try {
    // 만드는 · 채우는 · 버리는 길이 실제 브라우저에서 이어지는지 본다. 속성 목록은 표의 세 번째 모양
    // (`variant="record"`)이라 배치 규칙 자체는 `list-layout.test.ts` 가 DOM 없이 본다.
    // ⚠ 익스포트 절 **뒤**에 있다(표를 하나 더 만든다).
      const templatesOf = async (dataSourceId) => (await api('GET', `/data-sources/${dataSourceId}/templates`)).body?.templates ?? []
      /** 서버가 그 값이 될 때까지 기다린다 — 화면의 저장은 blur · Enter 뒤 한 왕복이다. */
      const untilTitle = async (dataSourceId, title) => {
        for (let i = 0; i < 40; i += 1) {
          if ((await templatesOf(dataSourceId))[0]?.title === title) return true
          await sleep(200)
        }
        return false
      }

      const stamp = Date.now()
      const db = (await api('POST', '/databases', { name: `템플릿 화면 ${stamp}` })).body.database
      const memo = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '메모', type: 'rich_text' })).body.property.id

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-templates-button"]')`, 15000)

      await clickOn('[data-testid="db-templates-button"]')
      check('★ 도구줄의 "템플릿" 이 패널을 연다 — 처음에는 비어 있다고 말한다',
        await waitFor(`!!document.querySelector('[data-testid="db-templates-empty"]')`, 8000),
        await evaluate(`document.querySelector('[data-testid="db-templates-panel"]')?.textContent ?? '패널 없음'`))

      await clickOn('[data-testid="db-template-new"]')
      check('★ "+ 새 템플릿" 을 누르면 목록에 선다',
        await waitFor(`document.querySelectorAll('[data-testid="db-template-open"]').length === 1`, 8000),
        await evaluate(`document.querySelector('[data-testid="db-templates-list"]')?.textContent ?? '목록 없음'`))

      await clickOn('[data-testid="db-template-open"]')
      check('★ 템플릿 편집 화면이 열린다 — 배너 · 이름 · 속성 목록 · 본문이 함께 선다',
        await waitFor(`/\\/templates\\/[0-9a-f-]{36}$/.test(location.pathname)
            && !!document.querySelector('[data-testid="template-banner"]')
            && !!document.querySelector('[aria-label="템플릿 이름"]')
            && !!document.querySelector('[data-testid="db-table"] td[data-property-id="${memo}"]')
            && !!document.querySelector('.blk-editor')`, 15000),
        await evaluate('location.pathname'))
      const templateId = (await evaluate('location.pathname')).split('/').pop()

      check('★ 속성 목록에는 제목 칸도 "+ 새로 만들기" 도 없다 — 이름은 `h1` 이, 행 만들기는 표가 쥔다',
        await evaluate(`[...document.querySelectorAll('[data-testid="db-table"] td[data-property-id]')].length === 1
            && !document.querySelector('[data-testid="db-add-row"]')
            && !document.querySelector('[data-testid="db-add-column"]')`),
        await evaluate(`[...document.querySelectorAll('[data-testid="db-table"] td[data-property-id]')]
            .map((td) => td.getAttribute('data-property-id')).join()`))

      // ── 이름 · 속성 · 본문을 채운다 ──
      await clickOn('[aria-label="템플릿 이름"]')
      // 이름이 이미 "새 템플릿"이다 — 전체 선택 뒤에 친다(`Input.insertText` 가 선택을 대체한다).
      // 안 그러면 뒤에 이어 붙어 "새 템플릿주간 회의"가 된다(처음 돌렸을 때 그랬다).
      await evaluate(`document.querySelector('[aria-label="템플릿 이름"]').select()`)
      await typeText('주간 회의')
      await key('Enter')
      check('★ 템플릿 이름을 고치면 title 셀에 저장된다 — 행은 `renamePage` 가 거부한다',
        await untilTitle(db.dataSourceId, '주간 회의'),
        JSON.stringify(await templatesOf(db.dataSourceId)))

      await clickOn(`[data-testid="db-table"] td[data-property-id="${memo}"]`)
      await key('Enter')
      await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 8000)
      await typeText('지난 주 회고부터')
      await key('Enter')
      check('★ 속성 칸을 고치면 템플릿 행에 저장된다 — 표와 같은 셀 편집기다',
        await waitFor(`document.querySelector('[data-testid="db-table"] td[data-property-id="${memo}"]')?.textContent.includes('지난 주 회고부터')`, 8000),
        await evaluate(`document.querySelector('[data-testid="db-table"] td[data-property-id="${memo}"]')?.textContent`))

      await clickOn('.blk-editor [data-block-id]')
      await typeText('안건을 적는다')
      check('★ 템플릿 본문도 협업 편집기다 — 친 글이 남는다',
        await waitFor(`document.querySelector('.blk-editor')?.textContent.includes('안건을 적는다')`, 8000),
        await evaluate(`document.querySelector('.blk-editor')?.textContent ?? ''`))

      // ── 표로 돌아온다 — 템플릿은 표에 없다(R1) ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
      check('★ 다 채운 뒤에도 템플릿은 표에 섞이지 않는다',
        await evaluate(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 0`),
        await evaluate(`document.querySelector('[data-testid="db-table"] tbody')?.textContent ?? ''`))

      // ── 화면에서 채운 것이 실제로 새 행에 실리는가(6c-2 의 서버와 이어 본다) ──
      const made = await api('POST', `/views/${db.defaultViewId}/rows`, { templateId })
      check('★ 화면에서 채운 이름 · 속성 · 본문이 새 행으로 간다',
        made.status === 201 && made.body?.row?.title === '주간 회의'
          && String(made.body.row.properties?.[memo]?.rich_text?.[0]?.plain_text ?? '').includes('지난 주 회고부터'),
        `${made.status} ${JSON.stringify(made.body?.row)}`)

      // ── 버리기 ──
      await clickOn('[data-testid="db-templates-button"]')
      await waitFor(`!!document.querySelector('[data-testid="db-template-delete"]')`, 8000)
      await clickOn('[data-testid="db-template-delete"]')
      check('★ "버리기" 를 누르면 목록에서 빠진다',
        await waitFor(`!!document.querySelector('[data-testid="db-templates-empty"]')`, 8000),
        await evaluate(`document.querySelector('[data-testid="db-templates-panel"]')?.textContent ?? '패널 없음'`))
    } catch (thrown) { await sectionThrew(thrown) } }

    if (sectionIf('데이터베이스 New ▾ — 템플릿으로 만들기 · 기본 템플릿 (템플릿 6c-4 · F-08-02 · F-08-03)')) { try {
    // 문구 규칙은 `new-row.test.ts` 가, 복제 · 덮기 · 빠진 것의 개수는 `template.db.test.ts` 가 본다. 여기서는 표와 보드의
    // 버튼이 실제로 그 길을 타는지, 그리고 **기본 템플릿이 버튼의 글자와 동작을 함께 바꾸는지**를 본다.
    // ⚠ 익스포트 절 **뒤**에 있다(표를 하나 더 만든다).
      const stamp = Date.now()
      const db = (await api('POST', '/databases', { name: `New 메뉴 ${stamp}` })).body.database
      const done = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '완료', type: 'checkbox' })).body.property.id
      const template = (await api('POST', `/data-sources/${db.dataSourceId}/templates`, { title: '주간 회의' })).body.template
      // 템플릿은 "완료" 를 켜 둔다 — 보드의 "체크 안 됨" 열에서 만들면 그 열의 값이 이겨야 한다.
      await api('PATCH', `/rows/${template.id}`, { cells: [{ propertyId: done, value: { type: 'checkbox', checkbox: true } }] })
      const rowsNow = async () => (await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows ?? []

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-add-row-menu"]')`, 15000)
      check('기본 템플릿이 없으면 버튼은 빈 항목을 만든다고 말한다',
        (await evaluate(`document.querySelector('[data-testid="db-add-row"]')?.textContent.trim()`)) === '+ 새로 만들기',
        await evaluate(`document.querySelector('[data-testid="db-add-row"]')?.textContent`))

      // ── ▾ 에서 고른다 ──
      await clickOn('[data-testid="db-add-row-menu"]')
      check('★ ▾ 가 빈 항목과 템플릿을 늘어놓는다',
        await waitFor(`!!document.querySelector('[data-testid="db-new-blank"]')
            && [...document.querySelectorAll('[data-testid="db-new-template"]')].map((b) => b.textContent.trim()).join() === '주간 회의'`, 8000),
        await evaluate(`document.querySelector('[data-testid="db-new-menu"]')?.textContent ?? '메뉴 없음'`))
      await clickOn(`[data-testid="db-new-template"][data-template-id="${template.id}"]`)
      check('★ 템플릿을 고르면 그 제목으로 행이 서고 제목 칸이 **그 제목을 담은 채로** 열린다 — 빈 글자로 덮지 않는다',
        await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 1
            && document.activeElement?.matches('[data-testid="db-cell-input"]')
            && document.activeElement.value === '주간 회의'`, 8000),
        await evaluate(`document.activeElement?.value ?? document.activeElement?.tagName`))
      // ★ Enter(= 저장)로 빠져나간다. Esc 는 초안을 **버리므로** 초안이 빈 글자여도 통과한다 — 위험한 길은 저장이다.
      await key('Enter')
      await sleep(600)
      const firstRows = await rowsNow()
      check('★ 저장하며 빠져나가도 제목이 지워지지 않고 템플릿의 셀이 실려 있다',
        firstRows.length === 1 && firstRows[0].title === '주간 회의' && firstRows[0].properties?.[done]?.checkbox === true,
        JSON.stringify(firstRows.map((r) => ({ title: r.title, done: r.properties?.[done] }))))

      // ── 기본으로 지정 → 버튼이 그 이름을 말하고, 그냥 누르면 그것으로 만든다 ──
      await clickOn('[data-testid="db-add-row-menu"]')
      await waitFor(`!!document.querySelector('[data-testid="db-new-set-default"]')`, 8000)
      await clickOn(`[data-testid="db-new-set-default"][data-template-id="${template.id}"]`)
      check('★ "기본으로" 를 누르면 버튼이 "+ 새 주간 회의" 가 된다',
        await waitFor(`document.querySelector('[data-testid="db-add-row"]')?.textContent.trim() === '+ 새 주간 회의'`, 8000),
        await evaluate(`document.querySelector('[data-testid="db-add-row"]')?.textContent`))
      const viewAfter = await api('GET', `/views/${db.defaultViewId}`)
      check('기본 지정은 서버의 뷰에 저장된다',
        viewAfter.body?.view?.defaultTemplateId === template.id, JSON.stringify(viewAfter.body?.view?.defaultTemplateId))

      await key('Escape')
      await clickOn('[data-testid="db-add-row"]')
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 2`, 8000)
      await key('Enter')
      await sleep(600)
      const secondRows = await rowsNow()
      check('★ 그냥 누르면 메뉴 없이 기본 템플릿으로 만든다',
        secondRows.length === 2 && secondRows[1].title === '주간 회의' && secondRows[1].properties?.[done]?.checkbox === true,
        JSON.stringify(secondRows.map((r) => r.title)))

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      check('★ 다시 열어도 버튼이 기본 템플릿의 이름을 말한다 — 서버 렌더가 이름까지 읽는다',
        await waitFor(`document.querySelector('[data-testid="db-add-row"]')?.textContent.trim() === '+ 새 주간 회의'`, 15000),
        await evaluate(`document.querySelector('[data-testid="db-add-row"]')?.textContent`))

      // ── 보드 — 열의 값이 템플릿의 값을 이긴다 ──
      const board = (await api('POST', `/databases/${db.id}/views`, { type: 'board', groupBy: { property_id: done } })).body.view
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${board.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-board-column"][data-group-key="false"] [data-testid="db-board-add-menu"]')`, 15000)
      await clickOn('[data-testid="db-board-column"][data-group-key="false"] [data-testid="db-board-add-menu"]')
      await waitFor(`!!document.querySelector('[data-testid="db-new-template"]')`, 8000)
      await clickOn(`[data-testid="db-new-template"][data-template-id="${template.id}"]`)
      check('★ 보드 열의 ▾ 로 템플릿을 고르면 카드가 **그 열에** 선다 — 템플릿은 "완료" 를 켰지만 열의 값이 이긴다',
        await waitFor(`document.querySelectorAll('[data-testid="db-board-column"][data-group-key="false"] [data-testid="db-board-card"]').length === 1
            && document.querySelectorAll('[data-testid="db-board-column"][data-group-key="true"] [data-testid="db-board-card"]').length === 2`, 8000),
        await evaluate(`[...document.querySelectorAll('[data-testid="db-board-column"]')].map((c) => c.dataset.groupKey + ':' + c.querySelectorAll('[data-testid="db-board-card"]').length).join(' ')`))
      check('보드의 제목 입력도 템플릿이 준 제목을 담고 열린다',
        (await evaluate(`document.querySelector('[data-testid="db-board-title-input"]')?.value ?? null`)) === '주간 회의',
        await evaluate(`document.querySelector('[data-testid="db-board-title-input"]')?.value ?? '입력 없음'`))
      await key('Enter')
      await sleep(600)
      const boardRows = await rowsNow()
      const fromBoard = boardRows.find((r) => !firstRows.concat(secondRows).some((o) => o.id === r.id))
      check('★ 서버에도 그 열의 값으로 저장됐다(완료 = false) · 제목은 템플릿의 것',
        fromBoard?.properties?.[done]?.checkbox === false && fromBoard?.title === '주간 회의',
        JSON.stringify(fromBoard ?? boardRows.map((r) => r.title)))

      // ── 기본 지정은 뷰마다 따로다 ──
      check('보드 뷰는 표 뷰의 기본 지정을 물려받지 않는다 — 기본은 뷰의 것이다',
        (await evaluate(`document.querySelector('[data-testid="db-board-add"]')?.getAttribute('aria-label') ?? ''`)).endsWith('에 새로 만들기')
          && !(await evaluate(`document.querySelector('[data-testid="db-board-add"]')?.getAttribute('aria-label') ?? ''`)).includes('템플릿'),
        await evaluate(`document.querySelector('[data-testid="db-board-add"]')?.getAttribute('aria-label')`))

      // ── 해제 ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-add-row-menu"]')`, 15000)
      await clickOn('[data-testid="db-add-row-menu"]')
      await waitFor(`!!document.querySelector('[data-testid="db-new-unset-default"]')`, 8000)
      await clickOn('[data-testid="db-new-unset-default"]')
      check('★ 기본을 해제하면 버튼이 다시 빈 항목을 말한다',
        await waitFor(`document.querySelector('[data-testid="db-add-row"]')?.textContent.trim() === '+ 새로 만들기'`, 8000),
        await evaluate(`document.querySelector('[data-testid="db-add-row"]')?.textContent`))
      await key('Escape')
    } catch (thrown) { await sectionThrew(thrown) } }
  } catch (thrown) { await sectionThrew(thrown) } }
}
