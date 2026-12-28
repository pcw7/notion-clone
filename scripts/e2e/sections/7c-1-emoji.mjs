export default async function run(e2e) {
  const { api, check, sectionIf, sectionThrew, uploadPixel } = e2e

  if (sectionIf('커스텀 이모지 — 라우트 (7c-1 · F-13-16)')) { try {
    // 이모지 라우트 — 이미지를 올린 파일로 이모지를 만든다(이름은 소문자로) · 목록 · 이름 바꾸기 · 거부 코드 · 지우면 목록에서 빠진다.
    const stamp = Date.now().toString(36)
    const name = `party-${stamp}`
    const made = await api('POST', '/emoji', { name: `:${name.toUpperCase()}:`, fileId: await uploadPixel() })
    check('★ 이모지를 만든다 — 201 · 이름은 소문자로 · 양 끝의 : 를 걷는다', made.status === 201 && made.body?.emoji?.name === name && made.body.emoji.canManage === true,
      JSON.stringify(made.body))
    const listed = await api('GET', '/emoji')
    check('목록에 선다', listed.status === 200 && listed.body?.emoji?.some((e) => e.id === made.body.emoji.id), String(listed.body?.emoji?.length))
    const renamed = await api('PATCH', `/emoji/${made.body.emoji.id}`, { name: `${name}-2` })
    const bad = await Promise.all([
      api('POST', '/emoji', { name: 'has space', fileId: await uploadPixel() }),
      api('POST', '/emoji', { name: `${name}-2`, fileId: await uploadPixel() }),
      api('POST', '/emoji', { name: `x-${stamp}`, fileId: 'not-a-file' }),
      api('PATCH', '/emoji/not-a-uuid', { name: 'x' }),
    ])
    check('이름 바꾸기 · 거부 — 400 invalid_name · 409 duplicate_name · 400 invalid_file · 404 not_found',
      renamed.status === 200 && JSON.stringify(bad.map((r) => `${r.status} ${r.body?.error}`)) === JSON.stringify(['400 invalid_name', '409 duplicate_name', '400 invalid_file', '404 not_found']),
      JSON.stringify([renamed.status, ...bad.map((r) => `${r.status} ${r.body?.error}`)]))
    const removed = await api('DELETE', `/emoji/${made.body.emoji.id}`)
    const after = await api('GET', '/emoji')
    check('지우면 목록에서 빠진다', removed.status === 200 && !after.body?.emoji?.some((e) => e.id === made.body.emoji.id))
  } catch (thrown) { await sectionThrew(thrown) } }
}
