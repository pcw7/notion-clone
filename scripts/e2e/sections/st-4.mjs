import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, click, evaluate, key, makePage, pagesUrl, patchPage, sectionIf, sectionThrew, send, typeText, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('트리 실시간이 표 편집을 깨지 않는다 (ST-4 · F-07-16)')) { try {
    // 트리 신호로 화면 전체를 다시 읽지 않는다 — 새 행의 제목 칸을 치는 동안 · 선택 칸의 옵션 편집기를 연 동안 다른 쪽이 트리를 바꿔도 편집이 그대로 남고,
    // 사이드바는(편집 중에도) 곧 따라간다. 이 탭을 새로 읽지 않았다는 표지도 그대로. 정본 [보강 ST-4].
    const stamp = Date.now().toString(36)
    const db = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `실시간표${stamp}` }) })).json()).database
    const other = await makePage(`실시간표 남의 글 ${stamp}`)
    const created = []
    const link = (id) => `nav[aria-label="페이지 트리"] a[href$="/${id}"]`
    const linkText = (id) => evaluate(`document.querySelector('${link(id)}')?.textContent ?? null`)
    const clickSel = async (selector) => {
      const p = await evaluate(`(() => {
          const e = document.querySelector(${JSON.stringify(selector)})
          if (!e) return null
          e.scrollIntoView({ block: 'center' })
          const r = e.getBoundingClientRect()
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
        })()`)
      if (p) await click(p.x, p.y)
      return p !== null
    }
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-add-row"]') && !!document.querySelector('${link(other)}')`, 15000)
      await waitHydrated(link(other), 15000)
      await sleep(1500)
      await evaluate(`window.__st4Mark = '${stamp}'`)
      const renderedAt = () => evaluate(`document.querySelector('[data-testid="sidebar-nav"]')?.dataset.renderedAt ?? null`)
      const at0 = await renderedAt()
      const viewId = await evaluate(`new URL(document.querySelector('nav[aria-label="뷰"] a').href).searchParams.get('v')`)
      const rowsApi = async () => (await fetch(`${apiUrl}/views/${viewId}/rows`, { headers: authed })).json()
      await clickSel('[data-testid="db-add-row"]')
      check('전제 — 새 행의 제목 칸이 편집 상태로 열린다', await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 8000))
      await sleep(1500)
      const head = `표 칸 ${stamp}`
      await typeText(head)
      const renamed = `실시간표 새 이름 ${stamp}`
      await patchPage(other, { title: renamed })
      check('★ 새 행을 치는 동안에도 사이드바는 곧 따라간다', await waitFor(`(document.querySelector('${link(other)}')?.textContent ?? '').includes(${JSON.stringify(renamed)})`, 15000), String(await linkText(other)))
      const mid = await evaluate(`({ value: document.activeElement?.value ?? null, onInput: !!document.activeElement?.matches('[data-testid="db-cell-input"]') })`)
      check('★ 그동안 친 글 · 포커스는 그대로다(다시 읽기가 칸을 닫지 않았다)', mid.value === head && mid.onInput, JSON.stringify(mid))
      const tail = ' 이어서'
      await typeText(tail)
      await key('Enter')
      check('★ 이어 치고 Enter — 저장하고 편집을 마친 칸(0:0)에 포커스가 남는다',
        await waitFor(`!document.querySelector('td[data-editing]') && document.activeElement?.dataset?.cell === '0:0'`, 3000), String(await evaluate(`document.activeElement?.dataset?.cell ?? null`)))
      let saved = null
      for (let i = 0; i < 50 && saved !== head + tail; i += 1) { saved = (await rowsApi()).rows?.[0]?.title ?? null; if (saved !== head + tail) await sleep(100) }
      check('제목이 서버에 저장된다', saved === head + tail, String(saved))
      // 다시 읽기는 신호 뒤 1초 몰아 보낸 응답이 늦게 닿을 수 있다 — 3초 더 지켜보아 바뀌지 않아야 한다
      const reRendered = await waitFor(`document.querySelector('[data-testid="sidebar-nav"]')?.dataset.renderedAt !== ${JSON.stringify(at0)}`, 3000)
      check('★ 사이드바는 서버 렌더를 다시 받지 않고 따라갔다(화면 전체를 다시 읽지 않았다 — ST-4)', at0 !== null && !reRendered, `${at0} → ${await renderedAt()}`)

      // 표의 선택(select) 칸 옵션 편집기를 연 동안
      const db2 = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `실시간선택표${stamp}` }) })).json()).database
      created.push(db2.id)
      await fetch(`${apiUrl}/data-sources/${db2.dataSourceId}/properties`, { method: 'POST', headers: authed, body: JSON.stringify({ name: '상태', type: 'select' }) })
      const titleProp = (await (await fetch(`${apiUrl}/views/${db2.defaultViewId}`, { headers: authed })).json()).view.columns.find((c) => c.type === 'title').propertyId
      await fetch(`${apiUrl}/views/${db2.defaultViewId}/rows`, { method: 'POST', headers: authed, body: JSON.stringify({ cells: [{ propertyId: titleProp, value: { type: 'title', title: [{ type: 'text', text: { content: '선택행', link: null }, plain_text: '선택행', href: null, annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' } }] } }] }) })
      const renamed2 = `실시간표 둘째 이름 ${stamp}`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db2.id}` })
      await waitFor(`!!document.querySelector('[data-cell="0:1"]') && !!document.querySelector('${link(other)}')`, 15000)
      await waitHydrated(link(other), 15000)
      await sleep(1500)
      await evaluate(`window.__st4Mark = '${stamp}'`)
      const at2 = await renderedAt()
      await clickSel('[data-cell="0:1"]')
      await key('Enter')
      check('전제 — 선택 칸의 옵션 편집기가 열린다', await waitFor(`!!document.querySelector('[data-testid="db-select-editor"]')`, 5000))
      await patchPage(other, { title: renamed2 })
      check('★ 옵션 편집기를 연 동안에도 사이드바는 곧 따라간다', await waitFor(`(document.querySelector('${link(other)}')?.textContent ?? '').includes(${JSON.stringify(renamed2)})`, 15000), String(await linkText(other)))
      check('★ 그동안 옵션 편집기는 닫히지 않았다 · 이 탭을 새로 읽지 않았다',
        (await evaluate(`!!document.querySelector('[data-testid="db-select-editor"]')`)) === true && (await evaluate(`window.__st4Mark`)) === stamp,
        String(await evaluate(`!!document.querySelector('[data-testid="db-select-editor"]')`)))
      const at3 = await renderedAt()
      check('★ 옵션 편집기 쪽도 서버 렌더를 다시 받지 않았다', at2 !== null && at3 === at2, `${at2} → ${at3}`)
    } finally {
      for (const id of [db.id, other, ...created]) await fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
