import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, clickSelector, evaluate, has, key, move, press, readRes, release, sectionIf, sectionThrew, send, setDark, snap,
    textRun, typeText, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('레이아웃 편집 — 끌어 옮기기 · 미리보기 (LE-1 · F-16-01)')) { try {
    // 손잡이를 끌어 목록 사이로 옮기고(놓을 줄 · 거부 · Esc 취소), 맨 위의 상자가 초안대로 이 행을 미리 보인다. 적용한 뒤 새로 읽어도 그
    // 배치 · 편집을 시작할 때의 버전을 붙든다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const post = async (path, body) => readRes(await fetch(`${apiUrl}${path}`, { method: 'POST', headers: authed, body: JSON.stringify(body) }))
    const created = (await post('/databases', { name: `끌기화면${stamp}`, privateTop: true })).body?.database
    const target = (await post('/databases', { name: `끌기대상${stamp}`, privateTop: true })).body?.database
    const ds = created?.dataSourceId
    const viewId = created?.defaultViewId
    const add = async (name, type) => (await post(`/data-sources/${ds}/properties`, { name, type })).body?.property?.id
    const memo = await add('메모', 'rich_text')
    const qty = await add('수량', 'number')
    const step = await add('단계', 'select')
    const flag = await add('확인', 'checkbox')
    const rel = (await post(`/data-sources/${ds}/relations`, { name: '관계', targetDataSourceId: target?.dataSourceId })).body?.property?.id
    const due = await add('마감', 'date')
    const link = await add('링크', 'url')
    const option = (await post(`/data-sources/${ds}/properties/${step}/options`, { name: '진행' })).body?.option?.id
    const titleId = (await readRes(await fetch(`${apiUrl}/views/${viewId}`, { headers: authed }))).body?.view?.columns?.find((c) => c.type === 'title')?.propertyId
    const rowId = (await post(`/views/${viewId}/rows`, { cells: [
      { propertyId: titleId, value: { type: 'title', title: [textRun('끌기 행')] } },
      { propertyId: qty, value: { type: 'number', number: 42 } },
      { propertyId: step, value: { type: 'select', select: { id: option } } },
      { propertyId: due, value: { type: 'date', date: { start: '2027-01-05' } } },
      { propertyId: link, value: { type: 'url', url: 'https://example.com' } },
    ] })).body?.row?.id

    const editor = '[data-testid="row-layout-editor"]'
    const box = '[data-testid="row-layout-preview-box"]'
    const row = (id) => `${editor} li[data-drag-id="${id}"]`
    const handle = (id) => `${row(id)} [data-testid="row-layout-handle"]`
    const zone = (name) => `${editor} [data-drop-list="${name}"]`
    const item = (id, testId) => `${row(id)} [data-testid="${testId}"]`
    const listIds = (name) => evaluate(`[...document.querySelectorAll('${zone(name)} li[data-drag-id]')].map((li) => li.getAttribute('data-drag-id'))`)
    const lists = async () => JSON.stringify([await listIds('pinned'), await listIds('main'), await listIds('panel'), await listIds('group')])
    const status = () => evaluate(`document.querySelector('[data-testid="row-layout-drag-status"]')?.textContent ?? null`)
    const lines = () => evaluate(`document.querySelectorAll('[data-testid="row-layout-drop-line"]').length`)
    const preview = (id) => evaluate(`(() => { const e = document.querySelector('${box} [data-preview-property="${id}"]'); return e ? [e.dataset.previewPlace, e.textContent] : null })()`)
    const openRow = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${rowId}` })
      return (await waitFor(`location.pathname.endsWith('${rowId}') && !!document.querySelector('[data-testid="row-title"]')`, 15000))
        && waitHydrated('[data-testid="row-properties"] td[data-property-id]')
    }
    const openEditor = async () => {
      for (let i = 0; i < 6; i += 1) {
        if (await has(editor)) return true
        await clickSelector('[data-testid="row-layout-edit"]')
        if (await waitFor(`!!document.querySelector('${editor}')`, 1500)) return true
      }
      return false
    }
    const pointOf = (selector, fraction = 0.5) => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
      return { x: r.x + Math.min(r.width / 2, 120), y: r.y + r.height * ${fraction} } })()`)
    /** 손잡이를 잡아 `to` 의 높이 `fraction` 자리로 끈다 — `drop: false` 면 누른 채로 돌아온다. */
    const dragTo = async (id, to, fraction = 0.5, { drop = true } = {}) => {
      await waitSteady(handle(id))
      const from = await pointOf(handle(id))
      const at = await pointOf(to, fraction)
      await move(from.x, from.y)
      await press(from.x, from.y)
      for (let i = 1; i <= 8; i += 1) await move(from.x + ((at.x - from.x) * i) / 8, from.y + ((at.y - from.y) * i) / 8, true)
      await sleep(80)
      if (drop) {
        await release(at.x, at.y)
        await sleep(80)
      }
      return at
    }
    const tall = () => send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1500, deviceScaleFactor: 1, mobile: false })
    const version = async () => (await dbQuery(`SELECT version::text AS v FROM page_layout WHERE data_source_id = $1`, [ds]))[0]?.v ?? '0'

    try {
      // ① 행에서 값을 고친 바로 뒤에 연다 — 미리보기는 고친 값
      await tall()
      await openRow()
      await clickSelector(`[data-testid="row-visible-properties"] td[data-property-id="${qty}"]`)
      if (!(await waitFor(`!!document.querySelector('[data-testid="db-cell-input"]')`, 1500))) await key('Enter')
      await waitFor(`!!document.querySelector('[data-testid="db-cell-input"]')`, 3000)
      await evaluate(`document.querySelector('[data-testid="db-cell-input"]').select()`)
      await typeText('77')
      await key('Enter')
      let saved = null
      for (let i = 0; i < 40 && saved !== 77; i += 1) {
        saved = ((await readRes(await fetch(`${apiUrl}/views/${viewId}/rows`, { headers: authed }))).body?.rows ?? []).find((r) => r.id === rowId)?.properties?.[qty]?.number ?? null
        if (saved !== 77) await sleep(100)
      }
      await openEditor()
      check('★ 값을 고친 바로 뒤에 편집을 열면 미리보기가 고친 값이다',
        saved === 77 && (await waitFor(`(document.querySelector('${box} [data-preview-property="${qty}"]')?.textContent ?? '').includes('77')`, 10000)),
        JSON.stringify([saved, await preview(qty)]))
      check('편집기로 포커스가 들어온다', await evaluate(`document.activeElement === document.querySelector('${editor}')`))
      const focusable = await evaluate(`(() => {
          const box = document.querySelector('${box}')
          const a = box.querySelector('a')
          a?.focus()
          return JSON.stringify([!!a, box.contains(document.activeElement)])
        })()`)
      check('★ 미리보기 안에는 포커스가 들어가지 않는다(링크가 있어도)', focusable === JSON.stringify([true, false]), focusable)

      // ② 묶음에서 고정으로 — 놓을 줄 · 적용 전에 미리보기가 바뀐다
      await dragTo(qty, zone('pinned'), 0.8, { drop: false })
      check('끄는 동안 — 놓을 줄 하나 · 끄는 줄은 흐리게',
        (await lines()) === 1 && (await evaluate(`getComputedStyle(document.querySelector('${row(qty)}')).opacity`)) === '0.4', String(await lines()))
      await snap('le-1-dragging.png')
      const over = await pointOf(zone('pinned'), 0.8)
      await release(over.x, over.y)
      await sleep(80)
      check('★ 묶음에서 끌어 고정으로', JSON.stringify(await listIds('pinned')) === JSON.stringify([qty]), await lists())
      check('★ 적용 전에 미리보기가 바뀐다 — 고정 자리에 이름과 값',
        JSON.stringify(await preview(qty))?.includes('수량') === true && (await preview(qty))?.[0] === 'pinned' && (await preview(qty))?.[1].includes('77'), JSON.stringify(await preview(qty)))
      check('놓은 뒤 글자가 선택되지 않았다', (await evaluate(`String(window.getSelection())`)) === '')

      // ③ 고정 안에서 차례 바꾸기
      await dragTo(step, zone('pinned'), 0.95)
      const appended = await listIds('pinned')
      await dragTo(step, row(qty), 0.2)
      check('★ 고정 안에서 차례를 바꾼다',
        JSON.stringify(appended) === JSON.stringify([qty, step]) && JSON.stringify(await listIds('pinned')) === JSON.stringify([step, qty]), await lists())

      // ④ 본문으로 끌어 표지 위에 놓기
      await dragTo(memo, row('property_group'), 0.2)
      check('★ 본문으로 끌어 속성 묶음 위에', JSON.stringify(await listIds('main')) === JSON.stringify([memo, 'property_group']), await lists())

      // ⑤ 관계형을 패널에 — 그대로이고 까닭을 말한다
      const before = await lists()
      await dragTo(rel, zone('panel'), 0.7, { drop: false })
      check('놓을 수 없는 목록 위 — 줄이 없고 커서가 not-allowed',
        (await lines()) === 0 && (await evaluate(`getComputedStyle(document.querySelector('${zone('panel')} h3')).cursor`)) === 'not-allowed', String(await lines()))
      const forbidden = await pointOf(zone('panel'), 0.7)
      await release(forbidden.x, forbidden.y)
      await sleep(80)
      check('★ 관계형을 패널에 놓으면 그대로이고 까닭을 말한다',
        (await lists()) === before && (await status()) === '관계형 속성은 상세 패널에 놓을 수 없습니다', JSON.stringify([await status(), await lists()]))

      // ⑥ 표지는 본문 밖으로 못 나간다
      await dragTo('property_group', zone('pinned'), 0.8)
      check('속성 묶음 표지는 본문 밖에 놓이지 않는다', (await lists()) === before && (await status())?.includes('본문 안에서만') === true, JSON.stringify(await status()))

      // ⑦ Esc — 끌기만 취소
      const esc = await dragTo(due, zone('pinned'), 0.8, { drop: false })
      await key('Escape')
      await sleep(80)
      const afterEsc = await lines()
      await release(esc.x, esc.y)
      await sleep(80)
      check('★ Esc 는 끌기만 취소한다 — 편집기는 그대로', afterEsc === 0 && (await lists()) === before && (await has(editor)), await lists())

      // ⑧ 상세 패널로 · 묶음으로 돌아가면 스키마 자리 · 단추도 그대로
      await dragTo(due, zone('panel'), 0.7)
      check('빈 패널에도 놓는다', JSON.stringify(await listIds('panel')) === JSON.stringify([due]), await lists())
      check('미리보기에 패널 칸이 선다', (await preview(due))?.[0] === 'panel')
      await dragTo(memo, zone('group'), 0.95)
      check('★ 묶음에 놓으면 스키마 자리', JSON.stringify(await listIds('group')) === JSON.stringify([memo, flag, rel, link]), await lists())
      await clickSelector(item(memo, 'row-layout-raise'))
      await clickSelector(item(memo, 'row-layout-up'))
      check('★ 단추로 옮기기가 그대로 된다', JSON.stringify(await listIds('main')) === JSON.stringify([memo, 'property_group']), await lists())

      // ⑨ 비었을 때 숨기기 — 이 행의 값으로
      check('전제 — 빈 "확인"은 아닌 "관계"가 상자에 있다', (await preview(rel))?.[0] === 'group', JSON.stringify(await preview(rel)))
      await evaluate(`(() => {
          const s = document.querySelector('${item(rel, 'row-layout-visibility')}')
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'empty')
          s.dispatchEvent(new Event('change', { bubbles: true }))
        })()`)
      check('★ "비었을 때 숨기기"로 바꾸면 빈 속성이 상자에서 사라진다',
        await waitFor(`!document.querySelector('${box} [data-preview-property="${rel}"]') && (document.querySelector('[data-testid="row-preview-hidden"]')?.textContent ?? '').includes('1개')`, 3000),
        JSON.stringify(await preview(rel)))
      await clickSelector('[data-testid="row-layout-property-icons"]')
      const iconsOff = await evaluate(`document.querySelectorAll('[data-testid="row-preview-icon"]').length`)
      await clickSelector('[data-testid="row-layout-property-icons"]')
      check('유형 아이콘 설정을 따른다', iconsOff === 0 && (await evaluate(`document.querySelectorAll('[data-testid="row-preview-icon"]').length`)) > 0, String(iconsOff))

      // 사진
      await evaluate(`window.scrollTo(0, 0)`)
      await snap('le-1-editor.png')
      await setDark(true)
      await snap('le-1-editor-dark.png')
      await setDark(false)

      // ⑩ 접기 · 붙어 있기(낮은 화면) · 가장자리에서 굴리기
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 700, deviceScaleFactor: 1, mobile: false })
      await evaluate(`window.scrollTo(0, document.documentElement.scrollHeight)`)
      await sleep(300)
      const stuck = await evaluate(`(() => {
          const p = document.querySelector('[data-testid="row-layout-preview"]').getBoundingClientRect()
          const bar = document.querySelector('[data-testid="page-topbar"]').getBoundingClientRect()
          return JSON.stringify([Math.round(p.top), Math.round(bar.bottom), Math.round(document.querySelector('${box}').getBoundingClientRect().height), Math.round(window.scrollY)])
        })()`)
      const [top, barBottom, height, scrolled] = JSON.parse(stuck)
      check('★ 아래로 굴려도 상자가 상단 바 바로 아래에 붙어 있고 높이가 16rem', scrolled > 0 && top === barBottom && height === 256, stuck)
      // 붙어 있는 미리보기가 가리지 않는 자리(화면 아래쪽)로 손잡이를 데려온다
      await evaluate(`window.scrollBy(0, document.querySelector('${handle(link)}').getBoundingClientRect().y - 600)`)
      await waitSteady(handle(link))
      const grip = await pointOf(handle(link))
      const startY = await evaluate('window.scrollY')
      await move(grip.x, grip.y)
      await press(grip.x, grip.y)
      await move(grip.x, grip.y - 30, true)
      await move(grip.x, 10, true)
      const rolled = await waitFor(`window.scrollY < ${startY} - 60`, 3000)
      await key('Escape')
      await release(grip.x, 10)
      check('화면 위 끝에 닿으면 스크롤한다', rolled, JSON.stringify([startY, await evaluate('window.scrollY')]))
      await evaluate(`window.scrollTo(0, 0)`)
      await clickSelector('[data-testid="row-layout-preview-toggle"]')
      const folded = !(await has(box))
      await clickSelector('[data-testid="row-layout-preview-toggle"]')
      check('접고 편다', folded && (await has(box)))

      // ⑪ 375px
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await sleep(400)
      await evaluate(`window.scrollTo(0, 0)`)
      const narrow = await evaluate(`(() => {
          const editor = document.querySelector('${editor}')
          const edge = editor.getBoundingClientRect().right
          const out = [...editor.querySelectorAll('li > *, [data-testid="row-layout-preview"] *')].filter((e) => !e.closest('${box} > *') && e.getBoundingClientRect().right > edge + 0.5).length
          const b = document.querySelector('${box}')
          return JSON.stringify([out, editor.scrollWidth - editor.clientWidth, b.scrollWidth - b.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth, Math.round(b.getBoundingClientRect().height)])
        })()`)
      check('★ 375px — 상자(11rem)와 목록이 넘치지 않는다', narrow === JSON.stringify([0, 0, 0, 0, 176]), narrow)
      await snap('le-1-375.png')
      await setDark(true)
      await snap('le-1-375-dark.png')
      await setDark(false)

      // ⑫ 적용 · 새로 읽어도 그 배치
      await tall()
      await openRow()
      await openEditor()
      await dragTo(qty, zone('pinned'), 0.8)
      await dragTo(memo, row('property_group'), 0.2)
      await dragTo(due, zone('panel'), 0.7)
      await clickSelector('[data-testid="row-layout-apply"]')
      await waitFor(`!document.querySelector('${editor}')`, 15000)
      await openRow()
      const applied = await evaluate(`JSON.stringify([
          [...document.querySelectorAll('[data-testid="row-pinned-properties"] td[data-property-id]')].map((e) => e.getAttribute('data-property-id')),
          [...document.querySelectorAll('[data-testid="row-module"]')].map((e) => e.getAttribute('data-property-id')),
          [...document.querySelectorAll('[data-testid="row-panel"] td[data-property-id]')].map((e) => e.getAttribute('data-property-id')),
        ])`)
      check('★ 적용한 뒤 새로 읽어도 그 배치', applied === JSON.stringify([[qty], [memo], [due]]), applied)

      // ⑬ 편집 중에 새 렌더가 와도 초안 · 시작할 때의 버전을 붙든다
      await openEditor()
      await clickSelector(item(flag, 'row-layout-pin'))
      const draft = await lists()
      const old = await version()
      const other = await fetch(`${apiUrl}/data-sources/${ds}/layout`, { method: 'PUT', headers: authed, body: JSON.stringify({ version: old, order: [], hidden: [link] }) })
      await evaluate(`(() => {
          const raw = window.fetch
          window.__le1Seen = 0
          window.fetch = (...args) => raw(...args).then(async (res) => {
            if ((res.headers.get('content-type') ?? '').includes('x-component')) { await res.clone().text(); window.__le1Seen += 1 }
            return res
          })
          window.next.router.refresh()
          return true
        })()`)
      const seen = await waitFor(`window.__le1Seen > 0`, 15000)
      await sleep(1200)
      check('새 렌더를 받아도 초안이 그대로', seen && (await lists()) === draft, await lists())
      await clickSelector('[data-testid="row-layout-apply"]')
      check('★ 시작할 때의 버전으로 보낸다 — 남의 변경을 덮지 않는다',
        other.ok && (await waitFor(`(document.querySelector('[data-testid="row-layout-error"]')?.textContent ?? '').includes('다른 사람이 먼저')`, 8000)),
        JSON.stringify([other.status, await version(), await evaluate(`document.querySelector('[data-testid="row-layout-error"]')?.textContent ?? null`)]))
      await clickSelector('[data-testid="row-layout-cancel"]')
    } finally {
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride', {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
