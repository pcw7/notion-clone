import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const { api, BASE, check, evaluate, readBody, saveBody, sectionIf, sectionThrew, send, textRun, waitFor, workspaceId } = e2e

  if (sectionIf('데이터베이스 복제 — 내용과 함께 (D-3 · F-02-09)')) { try {
    // 라우트의 기본(`{}`)은 내용과 함께 — 사본의 화면에 행이 서고(새 id) · 그 행을 열면 본문이 따라왔다 · 원본은 그대로. 정본 §3.5 [보강 D-1] ⑦ ⑧.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `내용 복제 ${stamp}` })).body.database
    const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((col) => col.type === 'title').propertyId
    const row = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun('복제될 행')] } }] })).body.row.id
    await saveBody(row, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('행 안의 글')], properties: {}, format: {}, children: [] }] })
    const copied = await api('POST', `/databases/${db.id}/duplicate`, {})
    check('★ 라우트의 기본은 내용과 함께 — 201 · 행 하나', copied.status === 201 && copied.body?.database?.rows === 1, JSON.stringify(copied))

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${copied.body.database.id}` })
    const shown = await waitFor(`[...document.querySelectorAll('[data-testid="db-table"] [data-row-id]')].some((e) => e.textContent.includes('복제될 행'))`, 15000)
    const copyRow = await evaluate(`[...document.querySelectorAll('[data-testid="db-table"] [data-row-id]')].find((e) => e.textContent.includes('복제될 행'))?.getAttribute('data-row-id') ?? null`)
    check('★ 사본의 화면에 그 행이 선다 — 새 id', shown && typeof copyRow === 'string' && copyRow !== row, JSON.stringify({ copyRow, row }))
    const body = copyRow === null ? null : await readBody(copyRow)
    check('그 행의 본문이 따라왔다', JSON.stringify(body?.doc?.blocks ?? []).includes('행 안의 글'), JSON.stringify(body?.doc?.blocks?.map((b) => b.type) ?? null))
  } catch (thrown) { await sectionThrew(thrown) } }
}
