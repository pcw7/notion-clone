import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, callJson, check, ctx, evaluate, move, press, release, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('캘린더 카드의 속성 (CC-1 · F-04-06)')) { try {
    // 뷰에서 "보임" 인 속성이 캘린더의 카드에 제목 아래로 한 줄씩 선다 — 뷰 순서 · 빈 값과 배치 기준 날짜 속성은 서지 않는다 · 숨기면 빠지고 높이가
    // 줄어 모두 숨기면 속성 없는 달력의 자리(막대 19px · 줄 22px · 주 224px)로 돌아온다 · 같은 날 카드끼리 · 다음 주 칸과 겹치지 않는다 · 월 보기는 셋과
    // "+N" · 끌어 옮기면 그 날짜로 저장 · 다른 곳(API)의 변경을 따라온다. 정본 §3.6 [보강 CC-1]. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const made = (await callJson('POST', '/databases', { name: `카드 속성 ${stamp}` })).database
    const target = (await callJson('POST', '/databases', { name: `카드 속성 대상 ${stamp}` })).database
    const ds = made.dataSourceId
    const addProp = async (body) => (await callJson('POST', `/data-sources/${ds}/properties`, body)).property.id
    const due = await addProp({ name: '마감', type: 'date' })
    const status = await addProp({ name: '상태', type: 'select' })
    const memo = await addProp({ name: '메모', type: 'rich_text' })
    const rel = (await callJson('POST', `/data-sources/${ds}/relations`, { name: '관계', targetDataSourceId: target.dataSourceId })).property.id
    const who = await addProp({ name: '담당', type: 'people' })
    const qty = await addProp({ name: '수량', type: 'number' })
    const big = await addProp({ name: '큰 건', type: 'formula', expression: 'prop("수량") > 5' })
    const titleOf = async (db) => (await callJson('GET', `/views/${db.defaultViewId}`)).view.columns.find((c) => c.type === 'title').propertyId
    const titleProp = await titleOf(made)
    const alpha = (await callJson('POST', `/views/${target.defaultViewId}/rows`, { cells: [
      { propertyId: await titleOf(target), value: { type: 'title', title: [textRun('알파')] } },
    ] })).row.id
    const doing = (await callJson('POST', `/data-sources/${ds}/properties/${status}/options`, { name: '진행' })).option.id
    const done = (await callJson('POST', `/data-sources/${ds}/properties/${status}/options`, { name: '완료' })).option.id
    const myName = (await callJson('GET', `/people?ids=${ctx.userId}`))?.names?.[ctx.userId]
    const selectCell = (id) => ({ propertyId: status, value: { type: 'select', select: { id } } })
    const memoCell = (text) => ({ propertyId: memo, value: { type: 'rich_text', rich_text: [textRun(text)] } })
    const mk = async (title, day, extra) => (await callJson('POST', `/views/${made.defaultViewId}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
      { propertyId: due, value: { type: 'date', date: { start: day } } },
      ...extra,
    ] })).row.id
    // 위 카드 — 다섯 속성이 다 있다 · 아래 카드 — 상태 하나 · 셋째 카드 — 셋 · 다음 주 카드 — 다른 주의 칸
    const r1 = await mk('위 카드', '2026-03-10', [selectCell(doing), memoCell('첫 메모'), { propertyId: who, value: { type: 'people', people: [{ id: ctx.userId }] } },
      { propertyId: qty, value: { type: 'number', number: 9 } }])
    const r2 = await mk('아래 카드', '2026-03-10', [selectCell(done)])
    const r3 = await mk('셋째 카드', '2026-03-10', [selectCell(doing), memoCell('셋째 메모')])
    const r4 = await mk('다음 주 카드', '2026-03-17', [selectCell(doing)])
    // 긴 값 — 셋째 줄이 칸보다 긴 관계이고 넷째가 있다("+1") · 다중 선택 넷(한 줄에 다 들지 않는다)
    const tag = await addProp({ name: '태그', type: 'multi_select' })
    const tagIds = []
    for (const name of ['아주 긴 첫째 태그', '아주 긴 둘째 태그', '아주 긴 셋째 태그', '아주 긴 넷째 태그']) {
      tagIds.push((await callJson('POST', `/data-sources/${ds}/properties/${tag}/options`, { name })).option.id)
    }
    const longRow = (await callJson('POST', `/views/${target.defaultViewId}/rows`, { cells: [
      { propertyId: await titleOf(target), value: { type: 'title', title: [textRun('이름이 아주아주 길어서 칸에 다 들지 않는 연결된 행')] } },
    ] })).row.id
    const r5 = await mk('긴 카드', '2026-03-24', [selectCell(doing), memoCell('메모도 아주 길어서 한 줄에 다 들지 않는다 — 끝이 줄임표로 잘린다'),
      { propertyId: who, value: { type: 'people', people: [{ id: ctx.userId }] } }])
    await callJson('POST', `/rows/${r5}/relations/${rel}`, { add: [longRow] })
    const r6 = await mk('태그 카드', '2026-03-25', [{ propertyId: tag, value: { type: 'multi_select', multi_select: tagIds.map((id) => ({ id })) } }])
    await callJson('POST', `/rows/${r1}/relations/${rel}`, { add: [alpha] })
    await callJson('POST', `/rows/${r3}/relations/${rel}`, { add: [alpha] })
    const calW = (await callJson('POST', `/databases/${made.id}/views`, { type: 'calendar', name: '주' })).view.id
    await callJson('PATCH', `/views/${calW}`, { calendar: { view_range: 'week' } })
    const calM = (await callJson('POST', `/databases/${made.id}/views`, { type: 'calendar', name: '달' })).view.id
    for (const view of [calW, calM]) await callJson('PATCH', `/views/${view}/columns/${qty}`, { visible: false })

    const BAR = (id) => `[data-testid="db-cal-event"][data-row-id="${id}"]`
    const linesOf = async (id) => JSON.parse(await evaluate(`JSON.stringify([...(document.querySelector('${BAR(id)}')?.querySelectorAll('[data-testid="db-cal-event-line"]') ?? [])].map((l) => l.textContent.trim()))`))
    const rectOf = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null
        const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height } })()`)
    const rowRectOf = (id) => evaluate(`(() => { const e = document.querySelector('${BAR(id)}')?.closest('[role="row"]'); if (!e) return null
        const r = e.getBoundingClientRect(); const n = e.nextElementSibling?.getBoundingClientRect()
        return { top: r.top, bottom: r.bottom, height: r.height, nextTop: n ? n.top : null } })()`)
    const lineCount = (id, n) => waitFor(`document.querySelector('${BAR(id)}') !== null && document.querySelector('${BAR(id)}').querySelectorAll('[data-testid="db-cal-event-line"]').length === ${n}`, 15000)
    const openWeek = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${calW}&w=2026-03-08` })
      await waitFor(`document.querySelectorAll('[data-testid="db-cal-event"]').length >= 3`, 15000)
    }
    const openMonth = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${calM}&m=2026-03` })
      await waitFor(`document.querySelectorAll('[data-testid="db-cal-event"]').length >= 6`, 15000)
    }

    // ── 주 보기(여섯 줄까지) — 다섯 종류의 속성 ──
    await openWeek()
    const five = await lineCount(r1, 5)
    const t1 = await linesOf(r1)
    const wanted = ['진행', '첫 메모', '알파', myName ?? '(내 이름)', '큰 건']
    check('★ 선택 · 글 · 관계 · 사람 · 수식 속성이 카드에 제목 아래로 뷰 순서대로 선다 — 날짜 속성(마감)은 서지 않는다(다섯 줄뿐)',
      five && t1.length === 5 && wanted.every((w, i) => (t1[i] ?? '').includes(w)), JSON.stringify({ t1, wanted }))
    const head1 = await rectOf(`${BAR(r1)} [data-testid="db-cal-event-head"]`)
    const lineTops = JSON.parse(await evaluate(`JSON.stringify([...document.querySelectorAll('${BAR(r1)} [data-testid="db-cal-event-line"]')].map((l) => l.getBoundingClientRect().top))`))
    check('줄은 제목 줄 아래에서 위에서 아래로 쌓인다', head1 !== null && lineTops.length === 5 && lineTops[0] >= head1.bottom - 1 && lineTops.every((t, i) => i === 0 || t > lineTops[i - 1]),
      JSON.stringify({ head1, lineTops }))
    const two = await lineCount(r2, 1)
    const t2 = await linesOf(r2)
    check('★ 빈 값은 서지 않는다 — 상태만 있는 카드는 한 줄(메모 · 관계 · 담당 · 거짓인 수식은 줄이 없다)', two && t2.length === 1 && t2[0].includes('완료'), JSON.stringify(t2))
    const fullHeight = (await rectOf(BAR(r1)))?.height ?? 0

    // ── 숨기면 빠지고 높이가 줄어든다 · 모두 숨기면 속성 없는 달력의 자리 ──
    await callJson('PATCH', `/views/${calW}/columns/${who}`, { visible: false })
    await callJson('PATCH', `/views/${calW}/columns/${big}`, { visible: false })
    await openWeek()
    const three = await lineCount(r1, 3)
    const t3 = await linesOf(r1)
    const h3 = (await rectOf(BAR(r1)))?.height ?? 0
    check('★ 속성을 숨기면 카드에서 빠지고 높이가 그 줄 수만큼(둘 × 18px) 줄어든다',
      three && t3.length === 3 && !t3.join('|').includes(myName ?? '(내 이름)') && !t3.join('|').includes('큰 건') && Math.round(fullHeight - h3) === 36,
      JSON.stringify({ t3, fullHeight, h3 }))
    for (const pid of [status, memo, rel]) await callJson('PATCH', `/views/${calW}/columns/${pid}`, { visible: false })
    await openWeek()
    const none = await lineCount(r1, 0)
    const tops = JSON.parse(await evaluate(`JSON.stringify([${JSON.stringify(r1)}, ${JSON.stringify(r2)}, ${JSON.stringify(r3)}].map((id) => {
        const bar = document.querySelector('[data-testid="db-cal-event"][data-row-id="' + id + '"]'); const row = bar?.closest('[role="row"]')
        if (!bar || !row) return null
        const b = bar.getBoundingClientRect(); return { offset: Math.round(b.top - row.getBoundingClientRect().top), height: Math.round(b.height) }
      }))`))
    const weekRow = await rowRectOf(r1)
    check('★ 모두 숨기면 막대 높이 · 줄 자리 · 주의 높이가 속성 없는 달력과 같다(막대 19px · 줄 26 · 48 · 70 · 주 224px)',
      none && tops.every((t) => t !== null && t.height === 19) && JSON.stringify(tops.map((t) => t.offset).sort((a, b) => a - b)) === '[26,48,70]' && Math.round(weekRow?.height ?? 0) === 224,
      JSON.stringify({ tops, weekRow }))

    // ── 월 보기(셋까지) — "+N" · 겹치지 않는다 ──
    await openMonth()
    const capped = await lineCount(r1, 3)
    const more = await evaluate(`document.querySelector('${BAR(r1)} [data-testid="db-cal-event-more"]')?.textContent?.trim() ?? ''`)
    const moreInLast = await evaluate(`(() => { const lines = document.querySelectorAll('${BAR(r1)} [data-testid="db-cal-event-line"]')
        return lines.length > 0 && !!lines[lines.length - 1].querySelector('[data-testid="db-cal-event-more"]') })()`)
    const moreOn2 = await evaluate(`document.querySelectorAll('${BAR(r3)} [data-testid="db-cal-event-more"]').length + document.querySelectorAll('${BAR(r2)} [data-testid="db-cal-event-more"]').length`)
    check('★ 보이는 값이 다섯이면 셋과 "+2" — 마지막 줄 끝에 선다 · 셋 이하인 카드에는 "+N" 이 없다', capped && more === '+2' && moreInLast === true && moreOn2 === 0,
      JSON.stringify({ more, moreInLast, moreOn2 }))
    const longOk = await lineCount(r5, 3)
    const long = JSON.parse(await evaluate(`(() => { const bar = document.querySelector('${BAR(r5)}'); if (!bar) return 'null'
        const b = bar.getBoundingClientRect(); const m = bar.querySelector('[data-testid="db-cal-event-more"]')?.getBoundingClientRect()
        const badge = bar.querySelector('[data-testid="db-cal-event-line"]:last-child [data-testid="db-cal-badge"]')?.getBoundingClientRect()
        return JSON.stringify({ bar: [b.left, b.right], more: m ? [m.left, m.right] : null, badge: badge ? [badge.left, badge.right] : null }) })()`))
    check('★ 셋째 줄의 값이 칸보다 길어도 "+1" 이 카드 안에 다 보인다 — 값이 밀어내거나 덮지 않는다',
      longOk && long?.more !== null && long?.more !== undefined && long.more[1] <= long.bar[1] && long.more[1] > long.more[0] && long.badge !== null && long.badge[1] <= long.more[0] + 0.5,
      JSON.stringify(long))
    const oneLine = await lineCount(r6, 1)
    const chips = JSON.parse(await evaluate(`(() => { const line = document.querySelector('${BAR(r6)} [data-testid="db-cal-event-line"]'); if (!line) return 'null'
        const l = line.getBoundingClientRect(); const c = [...line.querySelectorAll('[data-testid="db-option-chip"]')].map((e) => e.getBoundingClientRect())
        return JSON.stringify({ line: [l.top, l.bottom], tops: c.map((r) => r.top), bottoms: c.map((r) => r.bottom) }) })()`))
    check('★ 다중 선택의 칩 넷은 한 줄에 선다 — 접히지 않고, 칩의 위아래가 줄 안에 든다',
      oneLine && chips?.tops?.length === 4 && chips.tops.every((t) => Math.abs(t - chips.tops[0]) < 0.5 && t >= chips.line[0]) && chips.bottoms.every((b) => b <= chips.line[1]),
      JSON.stringify(chips))
    const bars = JSON.parse(await evaluate(`JSON.stringify([${JSON.stringify(r1)}, ${JSON.stringify(r2)}, ${JSON.stringify(r3)}].map((id) => {
        const r = document.querySelector('[data-testid="db-cal-event"][data-row-id="' + id + '"]')?.getBoundingClientRect(); return r ? { top: r.top, bottom: r.bottom } : null
      }))`))
    const sorted = bars.filter((b) => b !== null).sort((a, b) => a.top - b.top)
    const monthRow = await rowRectOf(r1)
    const next = await rectOf(BAR(r4))
    check('★ 같은 날 카드 셋 — 속성이 많은 카드와 그 아래 카드가 겹치지 않는다(사각형)',
      sorted.length === 3 && sorted.every((b, i) => i === 0 || b.top >= sorted[i - 1].bottom), JSON.stringify(sorted))
    check('★ 맨 아래 카드가 자기 주 안에 들고 다음 주의 칸 · 카드와 겹치지 않는다',
      monthRow !== null && sorted.length === 3 && sorted[2].bottom <= monthRow.bottom && monthRow.nextTop !== null && Math.abs(monthRow.nextTop - monthRow.bottom) < 1.5
        && next !== null && next.top >= monthRow.bottom,
      JSON.stringify({ sorted, monthRow, next }))

    // ── 끌어 옮기기 · 다른 곳의 변경 ──
    await waitHydrated(BAR(r1))
    const center = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null
        const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    const from = await center(`${BAR(r1)} [data-testid="db-cal-event-head"]`)
    const to = await center('[data-testid="db-cal-day"][data-day="2026-03-12"]')
    if (from && to) {
      await move(from.x, from.y)
      await press(from.x, from.y)
      for (let i = 1; i <= 10; i += 1) {
        await move(from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10, true)
        await sleep(16)
      }
      await release(to.x, to.y)
    }
    let savedDay = ''
    for (let i = 0; i < 40 && savedDay !== '2026-03-12'; i += 1) {
      const rows = (await callJson('GET', `/views/${calM}/calendar?from=2026-03-01&to=2026-04-11`))?.rows ?? []
      savedDay = rows.find((r) => r.id === r1)?.properties?.[due]?.date?.start ?? ''
      if (savedDay !== '2026-03-12') await sleep(250)
    }
    check('★ 속성이 있는 카드를 끌어 다른 날(3/12)에 놓으면 그 날짜로 저장된다(막대가 높아도 날짜 칸으로 판정한다)', !!from && !!to && savedDay === '2026-03-12', JSON.stringify({ from, to, savedDay }))
    check('옮긴 뒤에도 카드는 같은 속성 줄을 그린다', await lineCount(r1, 3))

    await callJson('PATCH', `/rows/${r2}`, { cells: [memoCell('따라온 메모')] })
    const followed = await waitFor(`document.querySelector('${BAR(r2)}')?.querySelectorAll('[data-testid="db-cal-event-line"]').length === 2`, 15000)
    const t5 = await linesOf(r2)
    check('★ 다른 곳(API)에서 속성을 바꾸면 카드의 배지가 새로고침 없이 따라온다', followed && t5.some((t) => t.includes('따라온 메모')), JSON.stringify(t5))
  } catch (thrown) { await sectionThrew(thrown) } }
}
