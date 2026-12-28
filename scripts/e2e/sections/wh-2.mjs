export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, evaluate, HOOK_PORT, key, pagesUrl, sectionIf, sectionThrew, send, textOf, waitFor, workspaceId,
  } = e2e

  if (sectionIf('웹훅 시험 보내기 · 배달 기록 (WH-2)')) { try {
    // 페이지 웹훅 줄의 "시험 보내기" → 받는 서버가 `webhook.test` 를 서명과 함께 받는다 · 화면에 "보냈습니다(200)" · 곧바로 다시 누르면 속도 제한 문구 ·
    // 활동을 만들고 배달을 돌린 뒤 "배달 기록" 을 펼치면 한 줄(시험은 기록에 서지 않는다). 받는 서버는 127.0.0.1:HOOK_PORT — 앱은 그 주소만
    // 검사를 비켜 간다(바깥으로 나가지 않는다). 자기 데이터를 스스로 만든다.
    const { runWebhookDelivery } = await import(new URL('../../../src/lib/notification/webhook-delivery.ts', import.meta.url).href)
    const { verifyWebhookSignature } = await import(new URL('../../../src/lib/api/webhook-format.ts', import.meta.url).href)
    const { createServer } = await import('node:http')
    const received = []
    const receiver = createServer((req, res) => {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        received.push({ path: req.url, body: Buffer.concat(chunks).toString('utf8'), signature: req.headers['x-notion-signature'] ?? null })
        res.writeHead(200).end('ok')
      })
    })
    await new Promise((r) => receiver.listen(HOOK_PORT, '127.0.0.1', r))
    const savedAllow = process.env.OUTBOUND_ALLOW_HOSTS
    process.env.OUTBOUND_ALLOW_HOSTS = `127.0.0.1:${HOOK_PORT}`
    try {
      const stamp = Date.now()
      const page = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `시험${stamp}` }) })).json()).page.id
      const SECTION = '[data-testid="page-webhooks"]'
      const ITEM = `${SECTION} [data-testid="page-webhook"]`
      const RESULT = `${ITEM} [data-testid="webhook-test-result"]`
      const hookPath = `/test-hook-${stamp}`
      const created = await fetch(`${pagesUrl}/${page}/webhooks`, { method: 'POST', headers: authed, body: JSON.stringify({ url: `http://127.0.0.1:${HOOK_PORT}${hookPath}` }) })
      const hookId = (await created.json()).webhook?.id
      const madeKey = await fetch(`${pagesUrl}/${page}/webhooks/${hookId}/signing-key`, { method: 'POST', headers: authed })
      const signKey = (await madeKey.json()).key
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-testid="page-updates-open"]')`, 15000)
      const openPanel = async () => {
        for (let tries = 0; tries < 6; tries += 1) {
          await clickSelector('[data-testid="page-updates-open"]')
          if (await waitFor(`!!document.querySelector('${SECTION}')`, 3000)) return true
          if (await evaluate(`!!document.querySelector('[data-testid="page-updates"]')`)) await key('Escape')
        }
        return false
      }
      const opened = await openPanel()
      check('★ 웹훅 줄에 "시험 보내기" · "배달 기록" 단추가 선다',
        created.status === 201 && madeKey.status === 201 && opened
          && (await waitFor(`!!document.querySelector('${ITEM} [data-testid="webhook-test"]') && !!document.querySelector('${ITEM} [data-testid="webhook-deliveries-toggle"]')`, 8000)),
        String(await textOf(SECTION)).slice(0, 200))

      await clickSelector(`${ITEM} [data-testid="webhook-test"]`)
      const shown = await waitFor(`(document.querySelector('${RESULT}')?.textContent ?? '') === '보냈습니다(200)'`, 10000)
      const got = received.filter((r) => r.path === hookPath).at(-1)
      const body = got === undefined ? null : JSON.parse(got.body)
      check('★ 누르면 받는 서버가 webhook.test 를 받고 서명이 맞다 · 화면에 "보냈습니다(200)"',
        shown && body !== null && body.notion_clone?.events?.[0]?.type === 'webhook.test' && body.notion_clone.events.length === 1
          && got.signature !== null && verifyWebhookSignature(got.body, got.signature, signKey),
        JSON.stringify([await textOf(RESULT), got ?? null]))

      const before = received.length
      await clickSelector(`${ITEM} [data-testid="webhook-test"]`)
      const limited = await waitFor(`(document.querySelector('${RESULT}')?.textContent ?? '').startsWith('시험은 30초에 한 번만 보낼 수 있습니다.')`, 10000)
      check('★ 곧바로 다시 누르면 속도 제한 문구 — 받는 서버에는 가지 않는다',
        limited && received.length === before, String(await textOf(RESULT)))

      const emptyLog = await (async () => {
        await clickSelector(`${ITEM} [data-testid="webhook-deliveries-toggle"]`)
        return waitFor(`!!document.querySelector('${ITEM} [data-testid="webhook-deliveries-empty"]')`, 8000)
      })()
      check('★ 시험은 배달 기록에 서지 않는다 — 기록은 비었다', emptyLog, String(await textOf(`${ITEM} [data-testid="webhook-deliveries"]`)))

      // 활동 → 보내기를 이 판에서 돌린다(5분 창이 지난 시각) → 기록에 한 줄
      const renamed = await fetch(`${pagesUrl}/${page}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ title: `시험바꿈${stamp}` }) })
      const outcome = await runWebhookDelivery(new Date(Date.now() + 6 * 60_000), { workspaces: [workspaceId] })
      await key('Escape')
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-testid="page-updates-open"]')`, 15000)
      await openPanel()
      await waitFor(`!!document.querySelector('${ITEM} [data-testid="webhook-deliveries-toggle"]')`, 8000)
      await clickSelector(`${ITEM} [data-testid="webhook-deliveries-toggle"]`)
      const rowShown = await waitFor(`document.querySelectorAll('${ITEM} [data-testid="webhook-delivery-row"]').length === 1`, 8000)
      const rowText = String(await textOf(`${ITEM} [data-testid="webhook-delivery-row"]`))
      check('★ 배달을 돌린 뒤 기록에 한 줄 — 보냄 · 1번 시도 · HTTP 200 · 이벤트 수',
        renamed.ok && rowShown && rowText.startsWith('보냄 · ') && rowText.includes('1번 시도') && rowText.includes('HTTP 200') && rowText.includes('이벤트 1개'),
        JSON.stringify([outcome, rowText]))
    } finally {
      if (savedAllow === undefined) delete process.env.OUTBOUND_ALLOW_HOSTS
      else process.env.OUTBOUND_ALLOW_HOSTS = savedAllow
      receiver.closeAllConnections()
      await new Promise((r) => receiver.close(() => r()))
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
