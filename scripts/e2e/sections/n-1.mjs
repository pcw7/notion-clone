import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { api, BASE, check, clickSelector, evaluate, key, sectionIf, sectionThrew, send, typeText, waitFor, workspaceId } = e2e

  if (sectionIf('연결 고르개의 검색 (N-1 · F-04-13)')) { try {
    // 데이터 소스 패널의 "다른 데이터베이스 연결" — 검색칸에 이름을 치면 서버가 거른 그 원본 하나 · 맞지 않으면 "맞는 데이터베이스가 없습니다" ·
    // 고른 것을 연결한다. 정본 §3.6 [보강] 다중 data source ⑪ · HANDOFF §7 "고르개에 검색이 없다". 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const originalName = `찾을원본${stamp}`
    const original = (await api('POST', '/databases', { name: originalName })).body.database
    const container = (await api('POST', '/databases', { name: `찾는그릇${stamp}` })).body.database
    // 미끼 — 검색이 없으면 후보가 둘 이상이다(홀로 돌릴 때도 '하나' 가 검색을 가려내게)
    await api('POST', '/databases', { name: `다른미끼${stamp}` })
    const PANEL = '[data-testid="db-sources-panel"]'
    const SEARCH = '[data-testid="db-source-link-search"]'
    const options = `[...document.querySelectorAll('[data-testid="db-source-link-select"] option')].map((o) => o.value)`
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${container.id}` })
    await waitFor(`!!document.querySelector('[data-testid="db-sources-button"]')`, 15000)
    for (let i = 0; i < 5 && !(await evaluate(`!!document.querySelector('${PANEL}')`)); i += 1) {
      await clickSelector('[data-testid="db-sources-button"]')
      await waitFor(`!!document.querySelector('${PANEL}')`, 1500)
    }
    await clickSelector('[data-testid="db-source-link"]')
    check('전제 — 연결 고르개에 검색칸이 선다', await waitFor(`!!document.querySelector('${SEARCH}')`, 5000))

    await clickSelector(SEARCH)
    await typeText(originalName)
    const found = await waitFor(`(() => { const v = ${options}; return v.length === 1 && v[0] === ${JSON.stringify(original.dataSourceId)} })()`, 8000)
    check('★ 이름을 치면 서버가 거른 그 원본 하나', found, JSON.stringify(await evaluate(options)))
    await typeText('없는글자')
    check('맞지 않으면 "맞는 데이터베이스가 없습니다"', await waitFor(`(document.querySelector('[data-testid="db-source-link-empty"]')?.textContent ?? '').includes('맞는 데이터베이스가 없습니다')`, 8000))
    for (let i = 0; i < '없는글자'.length; i += 1) await key('Backspace')
    await waitFor(`(() => { const v = ${options}; return v.length === 1 && v[0] === ${JSON.stringify(original.dataSourceId)} })()`, 8000)
    await clickSelector('[data-testid="db-source-link-confirm"]')
    const linked = await (async () => {
      for (let i = 0; i < 60; i += 1) {
        const views = (await api('GET', `/databases/${container.id}/views`)).body?.views ?? []
        if (views.some((v) => v.dataSourceId === original.dataSourceId)) return true
        await sleep(250)
      }
      return false
    })()
    check('★ 찾은 원본을 연결한다', linked)
  } catch (thrown) { await sectionThrew(thrown) } }
}
