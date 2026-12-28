import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, evaluate, makePage, openTab, pagesUrl, patchPage, sectionIf, sectionThrew, send, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('트리 묻기 — 보이는 탭만 · 연결을 붙들지 않는다 (FX-15 · F-07-16)')) { try {
    // 트리 신호를 상시 연결(SSE)로 받으면 탭마다 호스트당 연결 6개를 갉아 다른 요청이 멈춘다(RT-3). 이제 보이는 탭만 5초마다 묻는다.
    // 정본 [보강 ST-1] ⑧. 숨김은 `document.visibilityState` 를 덮어 흉내 낸다(이 모듈이 읽는 값 그대로 — 탭을 실제로 가리지 않는다).
    const stamp = Date.now().toString(36)
    const here = await makePage(`묻기 내 글 ${stamp}`)
    const other = await makePage(`묻기 남의 글 ${stamp}`)
    const db = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `묻기표${stamp}` }) })).json()).database
    const link = (id) => `nav[aria-label="페이지 트리"] a[href$="/${id}"]`
    const linkHas = (id, text) => `(document.querySelector('${link(id)}')?.textContent ?? '').includes(${JSON.stringify(text)})`
    const setVisibility = (state) => evaluate(`(() => {
        if (${JSON.stringify(state)} === 'visible') delete document.visibilityState
        else Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
        document.dispatchEvent(new Event('visibilitychange'))
      })()`)
    const polls = () => evaluate('window.__treePolls ?? 0')
    try {
      // ① 묻는 길 — 세션이 없으면 revoked(401) · 있으면 바로 답한다(연결이 아니다)
      const anon = await fetch(`${apiUrl}/tree/changes?since=1`)
      const anonBody = await anon.json().catch(() => ({}))
      const asked = await fetch(`${apiUrl}/tree/changes?since=${Date.now() + 60_000}`, { headers: authed })
      const askedBody = await asked.json().catch(() => ({}))
      const stale = await (await fetch(`${apiUrl}/tree/changes?since=1`, { headers: authed })).json().catch(() => ({}))
      check('★ 묻는 길 — 세션이 없으면 401 · revoked, 있으면 JSON 으로 바로 답한다(미래의 since 는 바뀌지 않음 · 옛 since 는 바뀜 + 사이드바)',
        anon.status === 401 && anonBody.revoked === true && asked.status === 200 && askedBody.changed === false && typeof askedBody.at === 'number' &&
          stale.changed === true && typeof stale.at === 'number' && Array.isArray(stale.sidebar?.tree),
        JSON.stringify({ anon: anon.status, anonBody, asked: asked.status, askedBody, staleKeys: Object.keys(stale) }))

      // ② 보이는 탭은 5초마다 묻는다 · 숨은 탭은 묻지 않는다 · 보이게 되면 곧 따라간다
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${here}` })
      await waitFor(`!!document.querySelector('${link(other)}')`, 15000)
      await waitHydrated(link(other), 15000)
      await evaluate(`(() => { if (window.__treePollsOn) return; window.__treePollsOn = true; window.__treePolls = 0
          const f = window.fetch; window.fetch = function (input, init) { if (String(typeof input === 'string' ? input : input?.url).includes('/tree/changes')) window.__treePolls += 1; return f.call(this, input, init) } })()`)
      const asking = await waitFor(`window.__treePolls >= 2`, 14000)
      check('★ 보이는 탭은 5초마다 묻는다(14초 안에 두 번 이상)', asking, `${await polls()}번`)
      await setVisibility('hidden')
      await sleep(500)
      const before = await polls()
      const renamed = `묻기 새 이름 ${stamp}`
      await patchPage(other, { title: renamed })
      await sleep(12_000)
      const during = await polls()
      const stillOld = !(await evaluate(linkHas(other, renamed)))
      check('★ 숨은 탭은 묻지 않는다 — 다른 쪽이 바꿔도 12초 동안 요청이 없고 사이드바도 그대로다', during === before && stillOld, `묻기 ${before} → ${during} · 옛 이름 ${stillOld}`)
      await setVisibility('visible')
      check('★ 보이게 되면 곧 한 번 묻고 따라간다', await waitFor(linkHas(other, renamed), 8000), String(await evaluate(`document.querySelector('${link(other)}')?.textContent ?? null`)))
      check('보이게 된 뒤에는 다시 5초마다 묻는다', await waitFor(`window.__treePolls >= ${during + 3}`, 14000), `${await polls()}번`)

      // ③ 표 화면 탭 셋 — 같은 사용자의 표 변경 구독이 탭마다 하나씩 있어도 다른 요청이 멈추지 않는다(트리가 연결을 더 붙들지 않는다)
      const tabs3 = []
      try {
        for (let i = 0; i < 3; i += 1) {
          const tab = await openTab(`${BASE}/w/${workspaceId}/db/${db.id}`)
          tabs3.push(tab)
          await tab.waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
        }
        const last = tabs3[tabs3.length - 1]
        const started = Date.now()
        const answered = await last.evaluate(`Promise.race([
            fetch('/api/workspaces/${workspaceId}/pages/${other}/edit-info', { cache: 'no-store' }).then((r) => r.status),
            new Promise((resolve) => setTimeout(() => resolve('timeout'), 8000)),
          ])`)
        check('★ 표 화면 탭 셋을 열어도 다른 요청이 멈추지 않는다(8초 안에 답)', answered === 200, `${answered} · ${Date.now() - started}ms`)
        const renamed2 = `묻기 둘째 이름 ${stamp}`
        await patchPage(other, { title: renamed2 })
        check('★ 그 탭에서도 사이드바가 따라간다', await last.waitFor(linkHas(other, renamed2), 15000))
      } finally {
        for (const tab of tabs3) await tab.close().catch(() => undefined)
      }
    } finally {
      await setVisibility('visible').catch(() => undefined)
      for (const id of [here, other, db.id]) await fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
