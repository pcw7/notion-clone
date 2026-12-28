import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, block, check, evaluate, pagesUrl, patchPage, saveBody, sectionIf, sectionThrew, send, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('데이터베이스 · 템플릿 머리 경로 실시간 (ST-6 · F-07-16)')) { try {
    // 데이터베이스 화면 · 템플릿 편집 화면의 머리 경로도 새로 고침 없이 따라간다 — 그 표가 놓인 윗 페이지 이름 · 표 이름 · 표 아이콘.
    // 정본 [보강 ST-4] 끝 "ST-6". 신호는 ST-4 와 같다(트리 신호 → 지연 모듈이 /databases/[id]/trail 을 묻는다).
    const stamp = Date.now().toString(36)
    const mk = async (title, parentPageId) => (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title, ...(parentPageId === undefined ? {} : { parentPageId }) }) })).json()).page.id
    const host = await mk(`표윗글 ${stamp}`)
    const inline = (await (await fetch(`${pagesUrl}/${host}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `놓인표${stamp}` }) })).json()).database
    const top = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `틀표${stamp}` }) })).json()).database
    const tpl = (await (await fetch(`${apiUrl}/data-sources/${top.dataSourceId}/templates`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `머리틀 ${stamp}` }) })).json()).template
    const NAVSEL = 'nav[aria-label="상위 경로"]'
    const header = () => evaluate(`JSON.stringify([...document.querySelectorAll('${NAVSEL} a, ${NAVSEL} span.text-neutral-400')].map((e) => e.textContent.trim()))`)
    const hasText = (text) => waitFor(`(document.querySelector('${NAVSEL}')?.textContent ?? '').includes(${JSON.stringify(text)})`, 15000)
    const renderedAt = () => evaluate(`document.querySelector('[data-testid="sidebar-nav"]')?.dataset.renderedAt ?? null`)
    const crumbId = randomUUID()
    try {
      // 게이트 — 세션이 없으면 401 · 없는 표 · 다른 표의 템플릿 · uuid 가 아닌 것은 404 · 있으면 줄을 준다(`private, no-cache`)
      const dbTrail = `${apiUrl}/databases/${inline.id}/trail`
      const anon = await fetch(dbTrail)
      const missing = await fetch(`${apiUrl}/databases/${randomUUID()}/trail`, { headers: authed })
      const wrongTpl = await fetch(`${apiUrl}/databases/${inline.id}/trail?template=${tpl.id}`, { headers: authed })
      const badTpl = await fetch(`${apiUrl}/databases/${top.id}/trail?template=nope`, { headers: authed })
      const okRes = await fetch(dbTrail, { headers: authed })
      const okBody = await okRes.json().catch(() => ({}))
      const tplRes = await fetch(`${apiUrl}/databases/${top.id}/trail?template=${tpl.id}`, { headers: authed })
      const tplBody = await tplRes.json().catch(() => ({}))
      check('★ /databases/[id]/trail — 세션 없음 401 · 없는 표 404 · 다른 표의 템플릿 404 · 깨진 id 404 · 있으면 줄 · `private, no-cache`',
        anon.status === 401 && missing.status === 404 && wrongTpl.status === 404 && badTpl.status === 404
          && okRes.status === 200 && okBody.trail?.map((i) => i.label).join('/') === `워크스페이스/표윗글 ${stamp}/놓인표${stamp}`
          && okRes.headers.get('cache-control') === 'private, no-cache'
          && tplRes.status === 200 && tplBody.trail?.at(-1)?.id === tpl.id && tplRes.headers.get('cache-control') === 'private, no-cache',
        JSON.stringify({ anon: anon.status, missing: missing.status, wrongTpl: wrongTpl.status, badTpl: badTpl.status, ok: okRes.status, cc: okRes.headers.get('cache-control'), tpl: tplRes.status }))

      // ① 데이터베이스 화면
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${inline.id}` })
      await waitFor(`(document.querySelector('${NAVSEL}')?.textContent ?? '').includes(${JSON.stringify(`놓인표${stamp}`)})`, 15000)
      await waitHydrated(`${NAVSEL} a`, 15000)
      await sleep(1500)
      await evaluate(`window.__st6Mark = '${stamp}'`)
      const at0 = await renderedAt()
      check('전제 — 머리 경로가 처음 이름이다', (await header()) === JSON.stringify(['워크스페이스', `표윗글 ${stamp}`, `놓인표${stamp}`]), String(await header()))
      await patchPage(host, { title: `표윗글 새 이름 ${stamp}` })
      check('★ 표가 놓인 윗 페이지 이름을 바꾸면 데이터베이스 화면의 머리 경로가 새로고침 없이 따라간다', await hasText(`표윗글 새 이름 ${stamp}`), String(await header()))
      await fetch(`${apiUrl}/databases/${inline.id}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ name: `놓인표 새 이름 ${stamp}` }) })
      check('★ 데이터베이스 이름을 바꾸면 지금 칸이 따라간다', await hasText(`놓인표 새 이름 ${stamp}`), String(await header()))
      check('★ 이 탭을 새로 읽지 않았다 — 표지 · 사이드바 렌더 시각이 그대로다',
        (await evaluate(`window.__st6Mark`)) === stamp && (await renderedAt()) === at0, `${await evaluate('window.__st6Mark')} ${at0} → ${await renderedAt()}`)

      // ② 템플릿 편집 화면 — 본문에 breadcrumb 블록을 넣고(되면) 표 이름 · 아이콘을 바꾼다
      let blockSaved = true
      try {
        await saveBody(tpl.id, { blocks: [block(randomUUID(), 'paragraph', '틀 맨 위'), { id: crumbId, type: 'breadcrumb', title: [], properties: {}, format: {}, children: [] }] })
      } catch { blockSaved = false }
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${top.id}/templates/${tpl.id}` })
      await waitFor(`!!document.querySelector('[data-testid="template-banner"]') && (document.querySelector('${NAVSEL}')?.textContent ?? '').includes(${JSON.stringify(`틀표${stamp}`)})`, 15000)
      await waitHydrated(`${NAVSEL} a`, 15000)
      if (blockSaved) await waitFor(`!!document.querySelector('[data-block-id="${crumbId}"] .blk-breadcrumb-item')`, 15000).catch(() => {})
      await sleep(1500)
      await evaluate(`window.__st6Mark = '${stamp}t'`)
      const at1 = await renderedAt()
      check('전제 — 템플릿 머리 경로가 처음 이름이다', (await header()) === JSON.stringify(['워크스페이스', `틀표${stamp}`, '템플릿']), String(await header()))
      await fetch(`${apiUrl}/databases/${top.id}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ name: `틀표 새 이름 ${stamp}` }) })
      check('★ 데이터베이스 이름을 바꾸면 템플릿 화면의 머리 경로의 표 칸이 따라간다', await hasText(`틀표 새 이름 ${stamp}`), String(await header()))
      // 본문 저장이 실패하면 건너뛰지 않고 떨어진다 — 조용히 skip 되는 검사는 썩는다
      check('★ 템플릿 본문의 breadcrumb 블록도 따라간다',
        blockSaved && await waitFor(`(document.querySelector('[data-block-id="${crumbId}"] nav.blk-breadcrumb')?.textContent ?? '').includes(${JSON.stringify(`틀표 새 이름 ${stamp}`)})`, 15000),
        blockSaved ? String(await evaluate(`document.querySelector('[data-block-id="${crumbId}"] nav.blk-breadcrumb')?.textContent ?? '(없음)'`)) : '본문 저장(breadcrumb 블록)이 실패했다')
      await fetch(`${apiUrl}/databases/${top.id}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ icon: { type: 'emoji', emoji: '🔥' } }) })
      check('★ 데이터베이스 아이콘을 바꾸면 템플릿 화면의 머리 경로가 따라간다', await hasText('🔥'), String(await header()))
      check('★ 템플릿 화면도 새로 읽지 않았다', (await evaluate(`window.__st6Mark`)) === `${stamp}t` && (await renderedAt()) === at1, `${await evaluate('window.__st6Mark')} ${at1} → ${await renderedAt()}`)
    } finally {
      for (const id of [host, inline.id, top.id]) await fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
