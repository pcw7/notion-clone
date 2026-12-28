export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, clickUntil, evaluate, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('데이터베이스 복제 — 화면 (D-4 · F-02-09)')) { try {
    // 데이터베이스 화면의 "복제" → "내용 없이 복제" → 사본의 화면(같은 열 · 행 없음) · 사이드바의 ⧉ → 내용과 함께 사본(그 행). 정본 §3.5 [보강 D-1] ⑨.
    const stamp = Date.now()
    const name = `화면 복제 ${stamp}`
    const db = (await api('POST', '/databases', { name })).body.database
    const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((col) => col.type === 'title').propertyId
    await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun('화면의 행')] } }] })
    const atCopy = (copyName) => `(document.querySelector('[aria-label="데이터베이스 이름"]')?.value ?? document.querySelector('main h1')?.textContent ?? '') === ${JSON.stringify(copyName)}
        && location.pathname.startsWith(${JSON.stringify(`/w/${workspaceId}/db/`)}) && location.pathname !== ${JSON.stringify(`/w/${workspaceId}/db/${db.id}`)}`
    const rowCount = `document.querySelectorAll('[data-testid="db-table"] [data-row-id]').length`

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`!!document.querySelector('[data-testid="db-duplicate"]')`, 15000)
    await waitHydrated('[data-testid="db-duplicate"]')
    await clickUntil('[data-testid="db-duplicate"]', `!!document.querySelector('[data-testid="db-duplicate-menu"]')`)
    await clickSelector('[data-testid="db-duplicate-without"]')
    const withoutOk = await waitFor(`${atCopy(`${name} (1)`)} && !!document.querySelector('[data-testid="db-table"]') && ${rowCount} === 0`, 15000)
    check('★ 데이터베이스 화면의 "내용 없이 복제" — 사본의 화면으로 · 행은 없다', withoutOk,
      JSON.stringify({ at: await evaluate('location.pathname'), rows: await evaluate(rowCount) }))

    // 사이드바 줄의 ··· 메뉴 → 복제(SM-1 · 전에는 줄의 ⧉ 단추였다)
    const dbMenuSel = `[data-menu-row="${db.id}"] [data-testid="sidebar-item-menu-open"]`
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`!!document.querySelector('${dbMenuSel}')`, 15000)
    check('전제 — 사이드바의 데이터베이스 항목에 ··· 가 선다', await evaluate(`!!document.querySelector('${dbMenuSel}')`), '')
    await waitHydrated(dbMenuSel)
    await clickSelector(dbMenuSel)
    const dupItem = await waitFor(`!!document.querySelector('[data-testid="sidebar-menu-duplicate"]')`, 10000)
    check('전제 — 그 메뉴에 복제가 선다', dupItem, '')
    if (dupItem) {
      await clickSelector('[data-testid="sidebar-menu-duplicate"]')
      const withOk = await waitFor(`${atCopy(`${name} (1)`)} && [...document.querySelectorAll('[data-testid="db-table"] [data-row-id]')].some((e) => e.textContent.includes('화면의 행'))`, 15000)
      check('★ 사이드바 줄의 ··· 메뉴 → 복제 — 내용과 함께 사본(그 행)으로', withOk, JSON.stringify({ at: await evaluate('location.pathname'), rows: await evaluate(rowCount) }))
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
