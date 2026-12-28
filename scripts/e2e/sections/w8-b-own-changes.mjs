import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, key, sectionIf, sectionThrew, send, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('내가 만든 옵션 · 속성은 남의 변경이 아니다 (W8-b 고침 · F-04-14)')) { try {
    // 내가 만든 옵션 · 속성이 실린 다시 읽기의 답이 만들기의 답과 **같은 순간에**(또는 먼저) 오면, 표가 그것을 남의 변경으로 보고 새로 서서
    // 고른 칸 · 포커스가 사라졌다(전체 판에서 드물게 — W8-b 절의 아홉이 줄줄이 떨어졌다). 그 순간을 페이지 안에서 만든다: 만들기를
    // 서버가 끝낸 뒤, 그보다 먼저 출발한 행 읽기를 보내 둘을 정한 차례로 넘긴다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `내 스키마 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '단계', type: 'select' })
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    for (const name of ['가', '나']) {
      await api('POST', `/views/${view}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(name)] } }] })
    }
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]').length === 2`, 20000)
    await waitHydrated('[data-testid="db-table"] td[data-cell="0:1"]')

    /**
     * 만들기보다 **먼저 출발한** 다시 읽기를 붙든다 — 뷰 이름을 고쳐(열은 그대로다) 다시 읽기를 부르고, `made` 주소의 POST 를 서버가 끝낸
     * 뒤에야 보낸다. 그 답에는 내가 만든 것이 실린다. 두 답은 `order` 의 차례로 넘긴다.
     */
    const holdMade = async (made, order) => {
      await evaluate(`(() => {
          const real = window.__realFetch ?? (window.__realFetch = window.fetch.bind(window))
          const state = (window.__held = { reading: 0, rows: 0, made: 0, table: document.querySelector('[data-testid="db-table"]') })
          const gate = () => { let open; const wait = new Promise((done) => { open = done }); return { open, wait } }
          const answered = gate(), releaseMade = gate()
          const read = async (res) => { const body = await res.json(); return { ok: res.ok, status: res.status, headers: res.headers, json: async () => body } }
          window.fetch = async (input, init) => {
            const url = String(typeof input === 'string' ? input : input?.url)
            const method = String(init?.method ?? 'GET').toUpperCase()
            if (method === 'POST' && ${made}.test(url) && state.made === 0) {
              const answer = await read(await real(input, init))
              state.made = 1
              answered.open()
              await releaseMade.wait
              return answer
            }
            if (method === 'GET' && /\\/views\\/[^/]+\\/rows\\?/.test(url) && state.reading === 0) {
              state.reading = 1
              await answered.wait
              const answer = await read(await real(input, init))
              state.rows = 1
              if (${JSON.stringify(order)} === 'together') {
                // 만들기의 답 → 몇 마이크로태스크 뒤 행의 답 — 그 사이 화면은 다시 그리지 못한다
                releaseMade.open()
                for (let i = 0; i < 60; i += 1) await null
              } else setTimeout(releaseMade.open, 400)
              return answer
            }
            return real(input, init)
          }
          return true
        })()`)
      await api('PATCH', `/views/${view}`, { name: `뷰 ${Date.now()}` })
      return waitFor(`window.__held?.reading === 1`, 15000)
    }
    const held = () => evaluate(`JSON.stringify({ made: window.__held?.made, rows: window.__held?.rows, same: window.__held?.table?.isConnected === true,
        active: document.activeElement?.dataset?.cell ?? document.activeElement?.tagName ?? null })`)
    const letGo = () => evaluate(`(() => { if (window.__realFetch) window.fetch = window.__realFetch; return true })()`)

    // 속성 하나를 화면에서 더해 둔다 — 서버가 그린 화면의 열쇠(`contentKey`)보다 표가 앞선다. 이 뒤로 서버 화면을 다시 받으면 표가 새로 선다
    const addHere = async (name) => {
      await clickSelector('[data-testid="db-add-column"]')
      await waitFor(`document.activeElement?.matches('[data-testid="db-add-column-form"] input')`, 5000)
      await typeText(name)
    }
    await addHere('메모')
    await clickSelector('[data-testid="db-add-column-form"] button[type="submit"]')
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]').length === 3`, 10000)
    await sleep(1500)

    await clickSelector('[data-testid="db-table"] td[data-cell="0:1"]')
    if (!(await waitFor(`!!document.querySelector('[data-testid="db-select-editor"]')`, 1500))) await key('Enter')
    await waitFor(`document.activeElement?.matches('[data-testid="db-select-input"]')`, 5000)
    await typeText('방금 만든 옵션')
    await waitFor(`!!document.querySelector('[data-testid="db-create-option"]')`, 5000)
    const readFirst = await holdMade('/\\/options$/', 'together')
    await key('Enter')
    check('준비 — 만들기의 답과 그 옵션이 실린 다시 읽기의 답이 같은 순간에 왔다', readFirst && await waitFor(`window.__held?.rows === 1`, 15000), String(await held()))
    check('만든 옵션이 칸에 들어가고 편집기가 닫힌다', await waitFor(`!document.querySelector('[data-testid="db-select-editor"]')
        && document.querySelector('td[data-cell="0:1"] [data-testid="db-option-chip"]')?.textContent === '방금 만든 옵션'`, 8000), String(await held()))
    // 표가 새로 서는 것은 서버 화면을 다시 받은 뒤다 — 그 시간을 준다
    await sleep(2500)
    check('★ 내가 만든 옵션을 남의 변경으로 보지 않는다 — 표가 새로 서지 않고 그 칸이 고른 채로 포커스를 지닌다',
      await evaluate(`window.__held?.table?.isConnected === true && document.activeElement?.dataset?.cell === '0:1'`), String(await held()))
    await letGo()
    await key('ArrowDown')
    check('★ 이어서 화살표가 듣는다', await waitFor(`document.activeElement?.dataset?.cell === '1:1'`, 3000), String(await held()))

    await addHere('방금 만든 속성')
    const readBefore = await holdMade('/\\/properties$/', 'rows-first')
    await clickSelector('[data-testid="db-add-column-form"] button[type="submit"]')
    check('준비 — 속성이 실린 다시 읽기의 답이 만들기의 답보다 먼저 왔다', readBefore && await waitFor(`window.__held?.rows === 1`, 15000), String(await held()))
    await sleep(2500)
    const heads = () => evaluate(`JSON.stringify([...document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]')].map((th) => th.textContent.trim()))`)
    check('★ 내가 만든 속성을 남의 변경으로 보지 않는다 — 표가 새로 서지 않고 머리에 한 번만 붙는다',
      (await evaluate(`window.__held?.table?.isConnected === true`)) && (await evaluate(`document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]').length`)) === 4,
      `${await held()} · ${await heads()}`)
    await letGo()

    // 상태 속성은 옵션 셋과 기본값이 함께 생긴다 — 화면은 기본값을 모르고 붙인다. 그것만 달라서는 표가 새로 서지 않는다
    await evaluate(`(() => { window.__held = { table: document.querySelector('[data-testid="db-table"]') }; return true })()`)
    await addHere('방금 만든 상태')
    await evaluate(`(() => { const s = document.querySelector('select[aria-label="속성 유형"]'); s.value = 'status'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await clickSelector('[data-testid="db-add-column-form"] button[type="submit"]')
    const statusCame = await waitFor(`document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]').length === 5`, 10000)
    await sleep(2500)
    check('★ 상태 속성을 더해도 표가 새로 서지 않는다', statusCame && (await evaluate(`window.__held?.table?.isConnected === true`)), String(await heads()))

    // 진짜 남의 변경은 지금처럼 나타난다 — 속성도 · 옵션도
    const stageProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.name === '단계').propertyId
    const rowIds = (await api('GET', `/views/${view}/rows?`)).body.rows.map((r) => r.id)
    const theirs = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stageProp}/options`, { name: '남의 옵션' })).body.option.id
    const put = await api('PATCH', `/rows/${rowIds[1]}`, { cells: [{ propertyId: stageProp, value: { type: 'select', select: { id: theirs } } }] })
    check('★ 다른 곳에서 만든 옵션이 든 칸은 그 이름으로 나타난다',
      await waitFor(`document.querySelector('td[data-cell="1:1"] [data-testid="db-option-chip"]')?.textContent === '남의 옵션'`, 12000),
      String(await evaluate(`'${put.status} · ' + (document.querySelector('td[data-cell="1:1"]')?.textContent ?? '(칸이 없다)')`)))
    await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '남의 속성', type: 'number' })
    check('다른 곳에서 더한 속성은 그대로 나타난다',
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]').length === 6`, 15000), String(await heads()))
    await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
  } catch (thrown) { await sectionThrew(thrown) } }
}
