export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, clickUntil, evaluate, sectionIf, sectionThrew, send, setDark, setSelect, snap, src, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('DB automation — 정한 시각마다 (AE-1 · F-08-09)')) { try {
    // 정본 §3.10 [보강 AE-1]. 패널에서 "정한 시각마다"(매주 · 2030-01-07(월) · 08:30) → 고칠 행이 있어야 하는 액션은 고르는 자리에 없다 →
    // "다른 표에 행 추가"로 저장 → 목록의 요약 · 다음 회차 → DB 의 next_run_at 을 1분 전으로 옮기고 소비자를 한 번(워커 대신 · 이
    // 워크스페이스만) → 행 하나 · 실행 기록 "정한 시각" · 한 번 더 돌려도 하나 → 다른 트리거와 섞으면 저장이 막힌다 → 끄면 다음 회차가
    // 사라진다 → 어두운 테마 · 375px. 시각이 2030년이라 판의 날짜에 기대지 않는다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const { query: dbQuery } = await import(src('db/pool.ts'))
    const { runScheduledAutomations } = await import(src('automation/schedule.ts'))
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `정한 시각 ${stamp}` })).body.database
    const ds = db.dataSourceId
    const EDITOR = '[data-testid="db-automation-editor"]'
    const SUMMARY = '매주 월요일 오전 8:30'
    const NEXT = '다음: 2030년 1월 7일 (월) 오전 8:30'
    const has = (sel) => `!!document.querySelector(${JSON.stringify(sel)})`
    const textIs = (sel, text) => `document.querySelector(${JSON.stringify(sel)})?.textContent === ${JSON.stringify(text)}`
    const read = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`)
    const listed = async () => (await api('GET', `/data-sources/${ds}/automations`)).body?.automations ?? []
    const rowCount = async () => (await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows?.length ?? -1
    // 날짜 · 시각 칸 — React 가 듣는 input · change 를 함께
    const setField = (testId, value) => evaluate(`(() => {
        const el = document.querySelector('[data-testid="${testId}"]'); if (!el) return false
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)})
        el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }))
        return true })()`)
    const openPanel = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitHydrated('[data-testid="db-automations-button"]', 15000)
      await clickSelector('[data-testid="db-automations-button"]')
      return waitFor(has('[data-testid="db-automations-new"]'), 8000)
    }

    try {
      await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Seoul' })
      await openPanel()
      await clickSelector('[data-testid="db-automations-new"]')
      await waitFor(has(`${EDITOR} [data-testid="db-automation-trigger-type"]`), 5000)
      await setSelect(`${EDITOR} [data-testid="db-automation-trigger-type"]`, 'schedule')
      await waitFor(has(`${EDITOR} [data-testid="db-automation-schedule-start"]`), 5000)
      await setField('db-automation-schedule-start', '2030-01-07')
      await setField('db-automation-schedule-time', '08:30')
      const previewShown = await waitFor(`(document.querySelector('[data-testid="db-automation-schedule-preview"]')?.textContent ?? '').startsWith(${JSON.stringify(NEXT)})`, 3000)
      const draftSummary = await read('[data-testid="db-automation-schedule-draft-summary"]')
      const preview = await read('[data-testid="db-automation-schedule-preview"]')
      check('★ "정한 시각마다" — 매주 · 시작일 · 시각을 고르면 요약과 다음 세 번이 보인다',
        previewShown && draftSummary === SUMMARY && (preview ?? '').split(' · ').length === 3, JSON.stringify({ draftSummary, preview }))

      const offered = await evaluate(`({ edit: ${has(`${EDITOR} [data-testid="db-automation-add-action"]`)},
          add: ${has(`${EDITOR} [data-testid="db-automation-add-row-action"]`)}, addTrigger: ${has(`${EDITOR} [data-testid="db-automation-add-trigger"]`)} })`)
      check('★ 트리거한 행이 없다 — "값 바꾸기"와 "+ 트리거"는 서지 않고 "다른 표에 행 추가"는 있다',
        !offered.edit && offered.add && !offered.addTrigger, JSON.stringify(offered))

      await clickUntil(`${EDITOR} [data-testid="db-automation-add-row-action"]`, has(`${EDITOR} [data-testid="db-automation-action"]`))
      await clickSelector(`${EDITOR} [data-testid="db-automation-editor-save"]`)
      const closed = await waitFor(`!${has(EDITOR)} && ${has('[data-testid="db-automation-item"]')}`, 8000)
      const made = (await listed())[0]
      const ITEM = `[data-testid="db-automation-item"][data-automation-id="${made?.id}"]`
      const TRIGGERS = `${ITEM} [data-testid="db-automation-triggers"]`
      const NEXT_LINE = `${ITEM} [data-testid="db-automation-next"]`
      const nextShown = await waitFor(textIs(NEXT_LINE, NEXT), 5000)
      const summary = await read(TRIGGERS)
      check('★ 저장 — 목록에 요약과 다음 회차 · 서버의 규칙은 브라우저의 시간대',
        closed && summary === SUMMARY && nextShown && made?.triggers?.[0]?.type === 'schedule' && made.triggers[0].rule.timeZone === 'Asia/Seoul',
        JSON.stringify({ closed, summary, next: await read(NEXT_LINE), triggers: made?.triggers }))

      // 시각이 됐다 — 다음 회차를 1분 전으로 옮기고 소비자를 두 번
      await dbQuery(`UPDATE automation_trigger SET next_run_at = date_trunc('minute', now()) - interval '1 minute' WHERE automation_id = $1 AND type = 'schedule'`, [made.id])
      const before = await rowCount()
      const tick = await runScheduledAutomations(new Date(), { workspaces: [workspaceId] })
      const again = await runScheduledAutomations(new Date(), { workspaces: [workspaceId] })
      const after = await rowCount()
      check('★ 소비자를 한 번 — 행 하나가 생기고 · 한 번 더 돌려도 그대로다',
        before === 0 && tick.ran === 1 && tick.failed === 0 && again.ran === 0 && after === 1, JSON.stringify({ before, tick, again, after }))

      await openPanel()
      await clickSelector(`${ITEM} [data-testid="db-automation-runs-button"]`)
      await waitFor(has(`${ITEM} [data-testid="db-automation-run"]`), 8000)
      const record = await evaluate(`(() => { const r = [...document.querySelectorAll(${JSON.stringify(`${ITEM} [data-testid="db-automation-run"]`)})]
          return { n: r.length, status: r[0]?.dataset.status ?? null, row: r[0]?.querySelector('[data-testid="db-automation-run-row"]')?.textContent ?? null } })()`)
      const nextAfter = await read(NEXT_LINE)
      check('★ 실행 기록 — 성공 한 줄 · 트리거한 것은 "정한 시각" · 다음 회차는 다시 앞날',
        record.n === 1 && record.status === 'success' && record.row === '정한 시각' && nextAfter === NEXT, JSON.stringify({ record, nextAfter }))

      // 다른 트리거와 섞기 — 행 추가로 바꾸고 하나 더해 그것을 "정한 시각마다"로
      const SECOND = `${EDITOR} [data-testid="db-automation-trigger"]:nth-of-type(2) [data-testid="db-automation-trigger-type"]`
      await clickSelector(`${ITEM} [data-testid="db-automation-edit"]`)
      await waitFor(has(`${EDITOR} [data-testid="db-automation-schedule-start"]`), 5000)
      await setSelect(`${EDITOR} [data-testid="db-automation-trigger-type"]`, 'page_added')
      await clickUntil(`${EDITOR} [data-testid="db-automation-add-trigger"]`, has(SECOND))
      await setSelect(SECOND, 'schedule')
      await waitFor(has('[data-testid="db-automation-schedule-alone"]'), 3000)
      await clickSelector(`${EDITOR} [data-testid="db-automation-editor-save"]`)
      const refused = await waitFor(textIs(`${EDITOR} [data-testid="db-automation-editor-error"]`, '"정한 시각마다" 는 다른 트리거와 함께 쓸 수 없습니다.'), 3000)
      const kept = (await listed())[0]?.triggers
      check('★ 다른 트리거와 함께면 저장이 막힌다(서버의 정의는 그대로)',
        refused && kept?.length === 1 && kept[0].type === 'schedule', JSON.stringify({ refused, kept }))
      await clickSelector(`${EDITOR} [data-testid="db-automation-editor-cancel"]`)
      await waitFor(`!${has(EDITOR)}`, 3000)

      // 어두운 테마 · 375px — 목록과 편집기
      await setDark(true)
      await snap('ae1-list-dark.png')
      await clickSelector(`${ITEM} [data-testid="db-automation-edit"]`)
      await waitFor(has(`${EDITOR} [data-testid="db-automation-schedule-preview"]`), 5000)
      await snap('ae1-editor-dark.png')
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      const fits = await evaluate(`(() => [...document.querySelectorAll(${JSON.stringify(`${EDITOR} [data-testid="db-automation-schedule"] :is(select, input)`)})]
          .map((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= -1 && r.right <= innerWidth + 1 }))()`)
      await snap('ae1-editor-375.png')
      check('★ 375px — 반복 규칙의 칸이 화면 안에 있다', fits.length >= 4 && fits.every(Boolean), JSON.stringify(fits))
      await send('Emulation.clearDeviceMetricsOverride')
      await clickSelector(`${EDITOR} [data-testid="db-automation-editor-cancel"]`)
      await waitFor(`!${has(EDITOR)}`, 3000)

      await clickSelector(`${ITEM} [data-testid="db-automation-toggle"]`)
      const off = await waitFor(`document.querySelector(${JSON.stringify(`${ITEM} [data-testid="db-automation-toggle"]`)})?.getAttribute('aria-checked') === 'false' && !${has(NEXT_LINE)}`, 8000)
      check('★ 끄면 다음 회차가 사라진다(요약은 남는다)', off && (await read(TRIGGERS)) === SUMMARY, JSON.stringify({ off, summary: await read(TRIGGERS) }))
    } finally {
      await setDark(false).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await send('Emulation.setTimezoneOverride', { timezoneId: '' }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
