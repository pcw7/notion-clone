import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, createUser, ctx, evaluate, joinAs, key, sectionIf, sectionThrew, send, setSelect, textRun, typeText,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('사람 속성 — 칸 · 고르개 (6g-2a · F-03-07)')) { try {
    // 속성 추가의 "사람" → 칸에서 Enter 로 고르개 → 이름으로 찾아 고르면 칩 · 서버 값 → × 로 빼면 빈 칸 → 행 화면에도 칩.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `담당표 ${stamp}` })).body.database
    const view = db.defaultViewId
    const mateName = `담당 동료 ${stamp}`
    const mate = await joinAs(workspaceId, await createUser(mateName), 'member')
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const row = (await api('POST', `/views/${view}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun('할 일')] } }] })).body.row.id

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`!!document.querySelector('[data-testid="db-add-column"]')`, 15000)
    for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('[data-testid="db-add-column-form"]')`)); i += 1) {
      await waitHydrated('[data-testid="db-add-column"]') // 서버가 그린 단추 — React 가 붙기 전의 클릭은 버려진다(10n-11)
      await clickSelector('[data-testid="db-add-column"]')
      await waitFor(`!!document.querySelector('[data-testid="db-add-column-form"]')`, 2000)
    }
    const offered = await evaluate(`[...(document.querySelector('select[aria-label="속성 유형"]')?.options ?? [])].some((o) => o.value === 'people' && o.textContent.includes('사람'))`)
    await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
    await typeText('담당')
    await setSelect('select[aria-label="속성 유형"]', 'people')
    await clickSelector('[data-testid="db-add-column-form"] button[type="submit"]')
    await waitFor(`[...document.querySelectorAll('thead th')].some((th) => th.textContent.includes('담당'))`, 15000)
    const pid = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.name === '담당')?.propertyId
    check('★ 속성 추가에 "사람" — 고르면 사람 열이 선다', offered && typeof pid === 'string', String(pid))

    const CELL = `tr[data-row-id="${row}"] td[data-property-id="${pid}"]`
    const valueOf = async () => {
      const rows = (await api('GET', `/views/${view}/rows`)).body?.rows ?? []
      return (rows.find((r) => r.id === row)?.properties?.[pid]?.people ?? []).map((p) => p.id).join(',')
    }
    // 서버 값은 브라우저 식이 아니다 — 여기서 몇 번 묻는다
    const serverUntil = async (want, ms = 20000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if ((await valueOf()) === want) return true
      return false
    }
    await clickSelector(CELL)
    await key('Enter')
    check('칸에서 Enter — 사람 고르개가 열리고 찾기 칸에 포커스', await waitFor(`document.activeElement?.matches('[data-testid="db-people-input"]')`, 5000))
    await typeText(mateName) // 이름 전체 — 전체 판에선 다른 절(18148)이 만든 "담당 동료" 가 같은 워크스페이스에 있어 먼저 골라진다
    await waitFor(`[...document.querySelectorAll('[data-testid="db-people-option"]')].some((o) => o.textContent.includes(${JSON.stringify(mateName)}))`, 20000)
    await key('Enter')
    // 서버 값이 먼저 — 쓰기 · 다시 읽기가 부하에서 늦어도 서버가 바뀐 뒤에 칩을 본다
    const mateSaved = await serverUntil(mate.userId)
    check('★ 고르면 칩이 서고 서버에 저장된다',
      mateSaved && (await waitFor(`(document.querySelector('${CELL} [data-testid="db-person-chip"]')?.textContent ?? '') === ${JSON.stringify(mateName)}`, 20000)),
      `${await evaluate(`document.querySelector('${CELL}')?.textContent ?? '(칸 없음)'`)} · ${await valueOf()} · 기대 ${mateName} · ${mate.userId}`)

    await clickSelector('[data-testid="db-people-remove"]')
    const cleared = await waitFor(`!document.querySelector('${CELL} [data-testid="db-person-chip"]')`, 20000)
    check('× 로 빼면 빈 칸 · 서버 값도 비었다', cleared && (await serverUntil('')), await valueOf())

    // 그사이 다른 사람이 더한 사람이 남는다(10n-3 · 정본 [보강] 사람 속성 ⑫). 다른 연결이 행을 잠근 채 칸에 "나"를 넣어 둔다 — 커밋
    // 전이라 화면은 볼 수 없다. 고르개에서 동료를 고르면 그 쓰기는 잠금을 기다렸다가 지금 값에 더한다(통째 값이면 "나"가 지워진다).
    const { getPool } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const holder = await getPool().connect()
    let waited = false
    try {
      await holder.query('BEGIN')
      await holder.query('SELECT 1 FROM block WHERE id = $1 FOR UPDATE', [row])
      await holder.query(
        `UPDATE page_property_value SET value = $3 WHERE page_id = $1 AND property_id = $2`,
        [row, pid, JSON.stringify({ type: 'people', people: [{ id: ctx.userId }] })],
      )
      await key('Enter')
      for (const end = Date.now() + 8000; Date.now() < end && !waited; await sleep(50)) {
        waited = Number((await holder.query(
          `SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        )).rows[0].n) >= 1
      }
      await holder.query('COMMIT')
    } finally {
      holder.release()
    }
    check('전제 — 고르개의 쓰기가 행의 잠금을 기다렸다(다른 사람의 쓰기가 먼저 끝난다)', waited)
    check('★ 그사이 다른 사람이 더한 사람이 남는다 — 고르개는 더하기로 보낸다 · 칸에 둘 다 선다',
      (await serverUntil(`${ctx.userId},${mate.userId}`)) &&
        (await waitFor(`document.querySelectorAll('${CELL} [data-testid="db-person-chip"]').length === 2`, 20000)),
      `${await valueOf()} · 칩 ${await evaluate(`document.querySelectorAll('${CELL} [data-testid="db-person-chip"]').length`)} · 기대 ${ctx.userId},${mate.userId}`)
    await key('Escape')

    await api('PATCH', `/rows/${row}`, { cells: [{ propertyId: pid, value: { type: 'people', people: [{ id: mate.userId }] } }] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${row}` })
    check('행 화면의 속성 묶음에도 이름 칩',
      await waitFor(`[...document.querySelectorAll('[data-testid="row-properties"] [data-testid="db-person-chip"]')].some((c) => c.textContent === ${JSON.stringify(mateName)})`, 15000))
  } catch (thrown) { await sectionThrew(thrown) } }
}
