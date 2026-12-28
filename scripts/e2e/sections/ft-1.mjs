import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, block, check, clickSelector, evaluate, saveBody, sectionIf, sectionThrew, send, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('모달의 포커스 가두기 (FT-1 · F-12)')) { try {
    // 정본 [보강 FT-1]. 화면을 덮는 모달(검색 · 기록 · 대체 텍스트 · 가져오기 · 단축키)은 Tab · Shift+Tab 을 (Tab 정지점 수 + 2)번 눌러도 포커스가 상자 안에 있고,
    // 닫으면 연 요소로 돌아온다. 자기 페이지로 시작해 끝에 휴지통으로 보낸다.
    const stamp = Date.now().toString(36)
    const page = (await (await fetch(`${apiUrl}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `포커스 가두기 ${stamp}` }) })).json()).page.id
    const img = randomUUID()
    await saveBody(page, {
      blocks: [
        { id: img, type: 'image', title: [], properties: { source: { type: 'external', url: `${BASE}/globe.svg` }, caption: [] }, format: {}, children: [] },
        block(randomUUID(), 'paragraph', '그림 뒤 문단'),
      ],
    })
    const tabKey = (shift) => async () => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 })
    }
    const escape = async () => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    }
    const stops = (sel) => evaluate(`[...document.querySelector(${JSON.stringify(sel)}).querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((el) => el.getClientRects().length > 0).length`)
    const insideNow = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.contains(document.activeElement) === true`)
    /** Tab · Shift+Tab 을 (정지점 + 2)번씩 — 한 번이라도 상자 밖이면 그 번호를 돌려준다. */
    const roundTrip = async (sel) => {
      const n = (await stops(sel)) + 2
      const escaped = []
      for (const shift of [false, true]) {
        for (let i = 0; i < n; i += 1) {
          await tabKey(shift)()
          if (!(await insideNow(sel))) escaped.push(`${shift ? 'S+' : ''}Tab#${i + 1}`)
        }
      }
      return { n, escaped }
    }
    const activeId = () => evaluate(`document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? null`)
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-testid="page-history-open"]') && !!document.querySelector('[data-testid="sidebar-shortcuts"]')`, 15000)
      await waitHydrated('[data-testid="page-history-open"]')

      // ① 검색 창 — 열기 전에 포커스를 둔 요소로 돌아온다
      {
        const SEL = '[data-testid="search-overlay"]'
        let opened = false
        for (let i = 0; i < 6 && !opened; i += 1) {
          await evaluate(`document.querySelector('[data-testid="sidebar-shortcuts"]').focus(); window.dispatchEvent(new CustomEvent('nc:open-search')); true`)
          opened = await waitFor(`!!document.querySelector('${SEL}')`, 1500)
        }
        const trip = opened ? await roundTrip(SEL) : { n: 0, escaped: ['안 열림'] }
        check('★ 검색 창 — Tab · Shift+Tab 을 (정지점 + 2)번씩 눌러도 포커스가 창 안에 있다', opened && trip.n >= 3 && trip.escaped.length === 0, JSON.stringify(trip))
        await escape()
        const closed = await waitFor(`!document.querySelector('${SEL}')`, 3000)
        const back = await activeId()
        check('★ 검색 창을 닫으면 포커스가 연 요소("단축키" 단추)로 돌아온다', closed && back === 'sidebar-shortcuts', String(back))
      }

      // ② 단축키 창
      {
        const SEL = '[data-testid="shortcuts-panel"]'
        let opened = false
        for (let i = 0; i < 6 && !opened; i += 1) {
          await clickSelector('[data-testid="sidebar-shortcuts"]')
          opened = await waitFor(`!!document.querySelector('${SEL}')`, 1500)
        }
        const trip = opened ? await roundTrip(SEL) : { n: 0, escaped: ['안 열림'] }
        check('★ 단축키 창 — Tab · Shift+Tab 이 창 밖으로 나가지 않는다', opened && trip.n >= 2 && trip.escaped.length === 0, JSON.stringify(trip))
        await escape()
        const closed = await waitFor(`!document.querySelector('${SEL}')`, 3000)
        const back = await activeId()
        check('단축키 창을 닫으면 포커스가 "단축키" 단추로 돌아온다', closed && back === 'sidebar-shortcuts', String(back))
      }

      // ③ 가져오기 창
      {
        const SEL = '[data-testid="import-dialog"]'
        let opened = false
        for (let i = 0; i < 6 && !opened; i += 1) {
          await clickSelector('[data-testid="sidebar-import"]')
          opened = await waitFor(`!!document.querySelector('${SEL}')`, 1500)
        }
        const trip = opened ? await roundTrip(SEL) : { n: 0, escaped: ['안 열림'] }
        check('★ 가져오기 창 — Tab · Shift+Tab 이 창 밖으로 나가지 않는다', opened && trip.n >= 2 && trip.escaped.length === 0, JSON.stringify(trip))
        await escape()
        const closed = await waitFor(`!document.querySelector('${SEL}')`, 3000)
        const back = await activeId()
        check('가져오기 창을 닫으면 포커스가 "가져오기" 단추로 돌아온다', closed && back === 'sidebar-import', String(back))
      }

      // ④ 기록 창
      {
        const SEL = '[data-testid="page-history"]'
        let opened = false
        for (let i = 0; i < 6 && !opened; i += 1) {
          await clickSelector('[data-testid="page-history-open"]')
          opened = await waitFor(`!!document.querySelector('${SEL}')`, 2000)
        }
        const trip = opened ? await roundTrip(SEL) : { n: 0, escaped: ['안 열림'] }
        check('★ 기록 창 — Tab · Shift+Tab 이 창 밖으로 나가지 않는다', opened && trip.n >= 1 && trip.escaped.length === 0, JSON.stringify(trip))
        await escape()
        const closed = await waitFor(`!document.querySelector('${SEL}')`, 3000)
        const back = await activeId()
        // "기록" 단추는 "···" 카드 안에 있어 창이 서면 카드가 닫힌다(단추가 숨는다) — 포커스는 카드를 여는 "···" 단추(page-menu)로 돌아온다
        check('★ 기록 창을 닫으면 포커스가 몸(body)이 아니라 연 자리("기록" 단추 또는 그 카드의 "···" 단추)로 돌아온다', closed && (back === 'page-history-open' || back === 'page-menu'), String(back))
      }

      // ⑤ 대체 텍스트 창
      {
        const SEL = '[data-testid="image-alt-dialog"]'
        let opened = false
        for (let i = 0; i < 6 && !opened; i += 1) {
          await clickSelector(`[data-block-id="${img}"] [data-testid="image-alt-open"]`)
          opened = await waitFor(`!!document.querySelector('${SEL}')`, 2000)
        }
        const trip = opened ? await roundTrip(SEL) : { n: 0, escaped: ['안 열림'] }
        check('★ 대체 텍스트 창 — Tab · Shift+Tab 이 창 밖으로 나가지 않는다', opened && trip.n >= 3 && trip.escaped.length === 0, JSON.stringify(trip))
        await escape()
        const closed = await waitFor(`!document.querySelector('${SEL}')`, 3000)
        const back = await activeId()
        check('대체 텍스트 창을 닫으면 포커스가 몸(body)이 아닌 곳으로 돌아온다', closed && back !== 'BODY' && back !== null, String(back))
      }
    } finally {
      await fetch(`${apiUrl}/pages/${page}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
