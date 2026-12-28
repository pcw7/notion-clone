import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, clickSelector, evaluate, pausedCount, releasePaused, releasePausedReversed, sectionIf, sectionThrew, send,
    setSelect, waitFor, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('보기 설정의 저장은 차례대로 (10n-75 · F-04-09)')) { try {
    // 필터 패널은 고칠 때마다 저장한다. 앞 저장이 끝나기 전에는 다음 저장을 보내지 않는다 — 앞 저장을 붙잡아 두면 다음 저장은 나가지 않고, 놓으면
    // 차례대로 가서 마지막으로 고른 것이 저장된다(붙잡힌 것을 거꾸로 놓아도). 전에는 둘이 함께 나가 늦게 닿은 옛 값이 남을 수 있었다(10n-44 의 전체 판).
    const stamp = Date.now()
    const made = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `저장 차례 ${stamp}` }) })).json()).database
    const schema = await (await fetch(`${apiUrl}/data-sources/${made.dataSourceId}/properties`, { method: 'POST', headers: authed, body: JSON.stringify({ name: '메모', type: 'rich_text' }) })).json()
    const memo = (schema?.schema?.properties ?? []).find((p) => p.name === '메모')?.id
    const RULE = '[data-testid="db-filter-rule"]'
    const OP = `${RULE} select[aria-label="필터 조건"]`
    const idle = () => waitFor(`!document.body.textContent.includes('저장하는 중…')`, 8000)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}` })
    await waitSteady('[data-testid="db-filter-button"]', 20000)
    await clickSelector('[data-testid="db-filter-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-filter-panel"]')`, 3000)
    await clickSelector('[data-testid="db-filter-add"]')
    await waitFor(`!!document.querySelector('${RULE}')`, 3000)
    await setSelect(`${RULE} select[aria-label="필터 속성"]`, memo)
    await waitFor(`[...document.querySelectorAll('${OP} option')].some((o) => o.value === 'is_not_empty')`, 5000)
    await idle()
    await sleep(300)
    // 이 뷰의 PATCH 만 붙잡는다(행 읽기 `/views/<id>/rows` 와 화면 새로 읽기는 지나간다)
    await send('Fetch.enable', { patterns: [{ urlPattern: `*/views/${made.defaultViewId}`, requestStage: 'Request' }] })
    let held = -1
    try {
      await setSelect(OP, 'is_empty')
      for (let i = 0; i < 60 && pausedCount() === 0; i += 1) await sleep(50)
      await setSelect(OP, 'is_not_empty')
      await sleep(1000)
      held = pausedCount()
      // 거꾸로 놓는다 — 둘이 함께 나갔다면 나중 것이 먼저 닿는다
      await releasePausedReversed()
      // 차례를 기다리던 다음 저장도 붙잡힌다 — 끝날 때까지 놓아 준다
      for (let i = 0; i < 100; i += 1) {
        if (pausedCount() > 0) await releasePaused()
        else if (await evaluate(`!document.body.textContent.includes('저장하는 중…')`)) break
        await sleep(50)
      }
    } finally {
      await send('Fetch.disable').catch(() => undefined)
      await releasePaused().catch(() => undefined)
    }
    await idle()
    const saved = (await (await fetch(`${apiUrl}/views/${made.defaultViewId}`, { headers: authed })).json())?.view?.filter
    const ops = JSON.stringify(saved ?? null).match(/"operator":"[a-z_]+"/g) ?? []
    check('★ 앞 저장이 끝나기 전에는 다음 저장을 보내지 않는다 — 붙잡아 둔 동안 나간 저장은 하나', held === 1, `붙잡힌 저장 ${held}개`)
    check('★ 저장된 것은 마지막으로 고른 것 — 거꾸로 놓아도 "비어 있지 않음"', ops.length === 1 && ops[0] === '"operator":"is_not_empty"', JSON.stringify(saved))
  } catch (thrown) { await sectionThrew(thrown) } }
}
