export default async function run(e2e) {
  const { api, BASE, check, evaluate, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('데이터베이스 복제 — 내용 없이 (D-1 · F-02-09)')) { try {
    // 라우트 `POST /databases/{id}/duplicate` `{ content: false }` → 사본의 데이터베이스 화면이 열리고 같은 열(사본의 속성) · 행은 없다 · 이름은
    // "… (1)" · `content` 가 참 · 거짓이 아니면 400. 정본 §3.5 [보강 D-1]. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const name = `복제할 표 ${stamp}`
    const db = (await api('POST', '/databases', { name })).body.database
    await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '단계', type: 'select' })
    await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [] })
    const refused = await api('POST', `/databases/${db.id}/duplicate`, { content: 'yes' })
    const copied = await api('POST', `/databases/${db.id}/duplicate`, { content: false })
    check('★ 라우트 — 내용 없이 복제(201) · content 가 참 · 거짓이 아니면 400',
      copied.status === 201 && typeof copied.body?.database?.id === 'string' && copied.body.database.id !== db.id && refused.status === 400,
      JSON.stringify({ copied: copied.status, refused: refused.status }))

    const copyId = copied.body.database.id
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${copyId}` })
    const ready = await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
    const seen = JSON.parse(await evaluate(`JSON.stringify({
        title: document.querySelector('[aria-label="데이터베이스 이름"]')?.value ?? document.querySelector('main h1')?.textContent ?? '',
        heads: [...document.querySelectorAll('[data-testid="db-table"] thead th')].map((th) => th.textContent.trim()).filter(Boolean),
        rows: document.querySelectorAll('[data-testid="db-table"] [data-row-id]').length,
      })`))
    check('★ 사본의 화면 — 같은 열 · 행은 없다 · 이름은 "… (1)"',
      ready && seen.heads.some((h) => h.includes('단계')) && seen.rows === 0 && seen.title.includes(`${name} (1)`), JSON.stringify(seen))
  } catch (thrown) { await sectionThrew(thrown) } }
}
