import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { api, BASE, check, clickSelector, evaluate, key, pressEnter, sectionIf, sectionThrew, send, setDark, SHIFT, snap, typeText, waitFor, workspaceId } = e2e

  if (sectionIf('폼의 질문 타입 — 다중 선택 · URL · 이메일 · 전화 (FQ-1 · F-13-01 · F-13-03)')) { try {
    // 편집 화면에서 네 질문을 만들고(최대 2개 · 다중 선택을 근거로 한 조건) · 공개 폼에서 키보드만으로 골라 낸다 · 최대 수에 닿으면 남은
    // 상자가 눌리지 않는다 · 틀린 이메일은 까닭을 말한다 · 표의 칸에 그대로 선다 · 375px 에서 넘치지 않는다.
    const stamp = Date.now().toString(36)
    const db = (await api('POST', '/databases', { name: `연락처 표 ${stamp}` })).body.database
    const prop = async (name, type) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name, type })).body.property.id
    const tags = await prop('관심', 'multi_select')
    const memo = await prop('메모', 'rich_text')
    const site = await prop('누리집', 'url')
    const mail = await prop('메일', 'email')
    const phone = await prop('전화', 'phone_number')
    const option = async (name) => (await api('POST', `/data-sources/${db.dataSourceId}/properties/${tags}/options`, { name })).body.option.id
    const ga = await option('가 분야')
    const na = await option('나 분야')
    const da = await option('띄어쓰기없이아주길게이어지는옵션이름은좁은화면에서꺾여야한다정말로꺾여야한다')
    const made = (await api('POST', `/databases/${db.id}/forms`, { name: `연락처 신청서 ${stamp}` })).body?.form
    const title = made.questions[0].propertyId
    const formOf = async () => (await api('GET', `/forms/${made.viewId}`)).body?.form
    const until = async (probe, ms = 8000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await probe()) return true
      return false
    }
    const choose = async (selector, value, done) => {
      // 서버 렌더 뒤 React 가 붙기 전의 change 는 사라진다 — 바라는 것이 설 때까지 다시 보낸다
      for (let i = 0; i < 10; i += 1) {
        await evaluate(`(() => {
            const s = document.querySelector(${JSON.stringify(selector)})
            if (!s) return
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)})
            s.dispatchEvent(new Event('change', { bubbles: true }))
          })()`)
        if (await until(done, 1500)) return true
      }
      return false
    }

    // ① 편집 화면 — 네 질문(+ 메모)을 더하고 최대 선택 수 · 다중 선택을 근거로 한 조건
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${made.viewId}` })
    await waitFor(`!!document.querySelector('[data-testid="form-add-select"]')`, 15000)
    const Q = (id) => `[data-testid="form-question"][data-property-id="${id}"]`
    for (const id of [tags, memo, site, mail, phone]) {
      await choose('[data-testid="form-add-select"]', id, () => evaluate(`document.querySelector('[data-testid="form-add"]')?.disabled === false`))
      await clickSelector('[data-testid="form-add"]')
      await waitFor(`!!document.querySelector('${Q(id)}') && document.querySelector('[data-testid="form-add-select"]')?.disabled !== true`, 8000)
    }
    const types = (await formOf())?.questions?.map((q) => q.type)
    check('★ 편집 화면에서 다중 선택 · URL · 이메일 · 전화 질문을 더한다 — 서버',
      JSON.stringify(types) === JSON.stringify(['title', 'multi_select', 'rich_text', 'url', 'email', 'phone_number']), JSON.stringify(types))

    const MAX = `${Q(tags)} [data-testid="form-question-max"]`
    await clickSelector(MAX)
    await typeText('2')
    await pressEnter()
    const limited = await until(async () => (await formOf())?.questions?.[1]?.maxSelections === 2)
    check('★ "최대 선택 수" 2 — 서버 · 다중 선택 질문에만 칸이 있다',
      limited && (await evaluate(`document.querySelectorAll('[data-testid="form-question-max"]').length`)) === 1,
      JSON.stringify((await formOf())?.questions?.[1]))
    await choose(`${Q(memo)} [data-testid="form-question-logic-source"]`, tags, async () => (await formOf())?.questions?.[2]?.showWhen?.operator === 'contains')
    await waitFor(`document.querySelector('${Q(memo)} [data-testid="form-question-logic-option"]')?.disabled === false`, 8000)
    await choose(`${Q(memo)} [data-testid="form-question-logic-option"]`, na, async () => (await formOf())?.questions?.[2]?.showWhen?.optionId === na)
    const when = (await formOf())?.questions?.[2]?.showWhen
    check('★ 다중 선택을 근거로 "나 분야가 들어 있으면" — 서버 · 다른 질문의 최대 선택 수는 그대로',
      when?.operator === 'contains' && when.optionId === na && (await formOf())?.questions?.[1]?.maxSelections === 2, JSON.stringify(when))
    await snap('fq-1-editor.png')

    const opened = await api('PATCH', `/forms/${made.viewId}`, { access: 'public' })
    const address = `${BASE}/f/${opened.body?.form?.settings?.token}`

    // ② 공개 화면 — 키보드만으로
    const space = async () => {
      const base = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text: ' ', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      await sleep(80)
    }
    const P = (id) => `[data-testid="public-form-question"][data-property-id="${id}"]`
    const BOX = (id) => `[data-testid="public-form-option"][value="${id}"]`
    const focused = (selector) => evaluate(`document.activeElement === document.querySelector(${JSON.stringify(selector)})`)
    const memoShown = `!!document.querySelector('${P(memo)}')`
    await send('Page.navigate', { url: address })
    await waitFor(`!!document.querySelector('[data-testid="public-form-body"]')`, 15000)
    const shape = JSON.parse(await evaluate(`JSON.stringify({
        set: document.querySelector('${P(tags)}')?.tagName,
        legend: document.querySelector('${P(tags)} > legend')?.textContent,
        described: (document.querySelector('${P(tags)}')?.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join('|'),
        inputs: ['${P(site)} input', '${P(mail)} input', '${P(phone)} input'].map((s) => {
          const el = document.querySelector(s)
          return [el?.type, el?.inputMode, el?.autocomplete]
        }),
        memo: ${memoShown},
      })`))
    check('★ 공개 화면 — 다중 선택은 fieldset · 최대 수를 설명으로 잇는다 · URL · 이메일 · 전화의 칸 종류 · 메모는 아직 없다',
      shape.set === 'FIELDSET' && shape.legend.includes('관심') && shape.described.includes('최대 2개까지') && !shape.memo
        && JSON.stringify(shape.inputs) === JSON.stringify([['url', 'url', ''], ['email', 'email', 'email'], ['tel', 'tel', 'tel']]),
      JSON.stringify(shape))

    // 수화 전의 키는 화면이 모른다 — 상자를 눌렀다 풀어 React 가 받는 것을 본 뒤 시작한다
    await clickSelector(BOX(ga))
    await clickSelector(BOX(ga))
    await clickSelector(`${P(title)} input`)
    await typeText(`응답자 ${stamp}`)
    await key('Tab')
    const onGa = await focused(BOX(ga))
    await space()
    await key('Tab')
    const onNa = await focused(BOX(na))
    await space()
    const appeared = await waitFor(memoShown, 5000)
    const full = await evaluate(`document.querySelector('${BOX(da)}')?.disabled === true && document.querySelector('${BOX(ga)}')?.disabled === false`)
    check('★ Tab · Space 로 둘을 고른다 — 최대 수에 닿으면 남은 상자가 눌리지 않는다 · 조건에 걸린 메모가 선다',
      onGa && onNa && full && appeared, JSON.stringify([onGa, onNa, full, appeared]))
    await space()
    const vanished = await waitFor(`!(${memoShown}) && document.querySelector('${BOX(da)}')?.disabled === false`, 5000)
    await space()
    check('★ "나" 를 풀면 메모가 숨고 남은 상자가 풀린다 — 다시 고르면 선다', vanished && (await waitFor(memoShown, 5000)), String(vanished))
    await key('Tab')
    const skipped = await focused(`${P(memo)} textarea`)
    await typeText(`메모 ${stamp}`)
    await key('Tab')
    await typeText('example.com/me')
    await key('Tab')
    await typeText('name@host')
    await key('Tab')
    await typeText('010-1234-5678')
    check('눌리지 않는 상자는 Tab 이 건너뛴다', skipped, String(skipped))
    await sleep(3200)
    await pressEnter()
    const flagged = await waitFor(`(document.querySelector('${P(mail)} [data-testid="public-form-issue"]')?.textContent ?? '') === '이메일 주소가 아닙니다'`, 8000)
    const tied = await evaluate(`(() => { const el = document.querySelector('${P(mail)} input'); return el?.getAttribute('aria-invalid') === 'true'
        && document.getElementById(el.getAttribute('aria-describedby'))?.textContent === '이메일 주소가 아닙니다' })()`)
    check('★ 틀린 이메일은 그 질문 아래에 까닭을 말한다 — 입력은 남고 설명으로 이어진다',
      flagged && tied && (await evaluate(`document.querySelector('${P(mail)} input')?.value`)) === 'name@host',
      await evaluate(`[...document.querySelectorAll('[role="alert"]')].map((e) => e.textContent).join(' / ')`))
    await snap('fq-1-error.png')

    await key('Tab', SHIFT)
    const back = await focused(`${P(mail)} input`)
    await key('End')
    for (let i = 0; i < 'name@host'.length; i += 1) await key('Backspace')
    await typeText('name@example.com')
    check('★ 고치면 그 질문의 까닭이 곧바로 걷힌다 — 다시 내기 전에', await waitFor(`document.querySelector('${P(mail)} [data-testid="public-form-issue"]') === null
      && document.querySelector('${P(mail)} input')?.getAttribute('aria-invalid') !== 'true'`, 3000), '')
    await snap('fq-1-light.png')
    await setDark(true)
    await snap('fq-1-dark.png')
    await setDark(false)
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 1100, deviceScaleFactor: 1, mobile: false })
      const fits = await waitFor(`innerWidth === 375 && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
          && [...document.querySelectorAll('.pub-form-option, .pub-form-field')].every((e) => e.getBoundingClientRect().right <= 376)`, 5000)
      check('★ 375px — 긴 옵션 이름은 꺾이고 가로로 넘치지 않는다', fits,
        await evaluate(`String(document.documentElement.scrollWidth) + ' / ' + document.documentElement.clientWidth`))
      await snap('fq-1-narrow.png')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
    await pressEnter()
    const sent = await waitFor(`!!document.querySelector('[data-testid="public-form-sent"]')`, 10000)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const cells = await dbQuery(
      `SELECT v.property_id, v.value FROM page p JOIN page_property_value v ON v.page_id = p.id WHERE p.data_source_id = $1 AND NOT p.is_template`,
      [db.dataSourceId],
    )
    const cell = (id) => cells.find((c) => c.property_id === id)?.value
    check('★ 키보드만으로 낸다 — 칸에 옵션 둘 · 메모 · URL · 이메일 · 전화',
      back && sent && JSON.stringify(cell(tags)?.multi_select) === JSON.stringify([{ id: ga }, { id: na }]) && cell(site)?.url === 'https://example.com/me'
        && cell(mail)?.email === 'name@example.com' && cell(phone)?.phone_number === '010-1234-5678' && cell(memo) !== undefined,
      JSON.stringify([back, sent, cells]))

    // ③ 표의 칸
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${db.defaultViewId}` })
    const inTable = await waitFor(`(() => { const t = document.querySelector('[data-testid="db-table"]')?.textContent ?? ''
        return ['가 분야', '나 분야', 'https://example.com/me', 'name@example.com', '010-1234-5678'].every((s) => t.includes(s)) })()`, 15000)
    check('★ 표의 칸에 그대로 선다', inTable, await evaluate(`document.querySelector('[data-testid="db-table"]')?.textContent?.slice(0, 300) ?? '(표 없음)'`))
  } catch (thrown) { await sectionThrew(thrown) } }
}
