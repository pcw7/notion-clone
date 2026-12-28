export default async function run(e2e) {
  const { api, check, sectionIf, sectionThrew } = e2e

  if (sectionIf('페이지 설정 — 서버 (3b-1 · F-16-09 · F-16-10)')) { try {
    // 레이아웃 적용(PUT …/layout)이 페이지 설정을 받는다 — 준 칸만 바꾸고 나머지는 그대로 · 틀린 값은 400. 기본값 · 머리 · 숨김과의
    // 관계는 DB 검사가 본다.
    const stamp = Date.now()
    const table = (await api('POST', '/databases', { name: `설정 ${stamp}` })).body.database
    const layoutUrl = `/data-sources/${table.dataSourceId}/layout`
    const wide = await api('PUT', layoutUrl, { version: '0', order: [], hidden: [], settings: { fullWidth: true, backlinks: 'off' } })
    const icons = await api('PUT', layoutUrl, { version: '1', order: [], hidden: [], settings: { showPropertyIcons: false } })
    check('★ 페이지 설정을 적용한다 — 준 칸만 바뀌고 나머지는 그대로다',
      wide.status === 200 && icons.status === 200
        && JSON.stringify(icons.body?.layout?.settings) === JSON.stringify({
          backlinks: 'off', inlineComments: 'default', showDiscussions: true, showPropertyIcons: false, fullWidth: true,
        }),
      JSON.stringify([wide.status, icons.body?.layout?.settings]))
    const bad = await api('PUT', layoutUrl, { version: '2', order: [], hidden: [], settings: { backlinks: 'sometimes' } })
    check('모르는 값은 400 invalid_layout', bad.status === 400 && bad.body?.error === 'invalid_layout', JSON.stringify(bad))
  } catch (thrown) { await sectionThrew(thrown) } }
}
