export default async function run(e2e) {
  const {
    api, authed, BASE, check, clickSelector, evaluate, HOOK_PORT, key, pagesUrl, sectionIf, sectionThrew, send, textOf, waitFor,
    workspaceId,
  } = e2e

  if (sectionIf('웹훅 서명 (WH-1 · F-08-13)')) { try {
    // 페이지 웹훅 칸 · DB automation 의 웹훅 액션에서 "서명 키 만들기" → 키가 한 번 보인다 → 다시 열면 "설정됨" · 키는 안 보인다 →
    // 사건을 일으키면 받는 서버가 **받은 바이트로** `X-Notion-Signature` 를 검증해 맞는다 · 다시 만들면 옛 키로는 안 맞는다.
    // 받는 서버는 127.0.0.1:HOOK_PORT — 앱은 그 주소만 검사를 비켜 간다. 보내기는 이 판에서 부른다. 자기 데이터를 스스로 만든다.
    const { runWebhookDelivery } = await import(new URL('../../../src/lib/notification/webhook-delivery.ts', import.meta.url).href)
    const { runAutomationDispatch } = await import(new URL('../../../src/lib/automation/dispatch.ts', import.meta.url).href)
    const { runAutomationWebhooks } = await import(new URL('../../../src/lib/automation/webhook-send.ts', import.meta.url).href)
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
      const verified = (path, key) => {
        const got = received.filter((r) => r.path === path).at(-1)
        return got !== undefined && got.signature !== null && verifyWebhookSignature(got.body, got.signature, key)
      }

      // ① 페이지 웹훅
      const page = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `서명${stamp}` }) })).json()).page.id
      const SECTION = '[data-testid="page-webhooks"]'
      const ITEM = `${SECTION} [data-testid="page-webhook"]`
      const openPanel = async () => {
        for (let tries = 0; tries < 6; tries += 1) {
          await clickSelector('[data-testid="page-updates-open"]')
          if (await waitFor(`!!document.querySelector('${SECTION}')`, 3000)) return true
          if (await evaluate(`!!document.querySelector('[data-testid="page-updates"]')`)) await key('Escape')
        }
        return false
      }
      const pagePath = `/sign-page-${stamp}`
      const created = await fetch(`${pagesUrl}/${page}/webhooks`, { method: 'POST', headers: authed, body: JSON.stringify({ url: `http://127.0.0.1:${HOOK_PORT}${pagePath}` }) })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-testid="page-updates-open"]')`, 15000)
      const opened = await openPanel()
      check('★ 서명 키가 없으면 "서명 키 없음" · "서명 키 만들기" 단추', created.status === 201 && opened
        && (await waitFor(`(document.querySelector('${ITEM} [data-testid="page-webhook-sign-state"]')?.textContent ?? '') === '서명 키 없음'
            && document.querySelector('${ITEM} [data-testid="page-webhook-sign-make"]')?.textContent === '서명 키 만들기'`, 8000)),
        String(await textOf(ITEM)))

      await clickSelector(`${ITEM} [data-testid="page-webhook-sign-make"]`)
      const shown = await waitFor(`/^whsec_[A-Za-z0-9_-]{43}$/.test(document.querySelector('${ITEM} [data-testid="page-webhook-key"]')?.textContent ?? '')`, 8000)
      const pageKey1 = String(await textOf(`${ITEM} [data-testid="page-webhook-key"]`))
      check('★ 만들면 키가 한 번 보인다 — 닫으면 볼 수 없다는 말 · 복사 단추 · 검증 안내 · 상태는 "설정됨"',
        shown && (await evaluate(`(() => { const t = document.querySelector('${ITEM} [data-testid="page-webhook-key-box"]')?.textContent ?? ''
            return t.includes('이 창을 닫으면 다시 볼 수 없습니다') && t.includes('X-Notion-Signature') && !!document.querySelector('${ITEM} [data-testid="page-webhook-key-copy"]') })()`))
          && (await waitFor(`(document.querySelector('${ITEM} [data-testid="page-webhook-sign-state"]')?.textContent ?? '').startsWith('서명 키 설정됨')
              && document.querySelector('${ITEM} [data-testid="page-webhook-sign-make"]')?.textContent === '다시 만들기'`, 8000)),
        pageKey1)

      const listedBody = JSON.stringify((await (await fetch(`${pagesUrl}/${page}/webhooks`, { headers: authed })).json()).webhooks ?? [])
      check('★ 읽기 API 는 키를 돌려주지 않는다 — 만든 날만', !listedBody.includes(pageKey1) && listedBody.includes('"signedAt":"'), listedBody.slice(0, 200))

      await fetch(`${pagesUrl}/${page}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ title: `서명한${stamp}` }) })
      await runWebhookDelivery(new Date(Date.now() + 6 * 60_000), { workspaces: [workspaceId] })
      check('★ 받는 서버가 받은 바이트 그대로 서명을 검증해 맞는다(페이지 웹훅)', verified(pagePath, pageKey1),
        JSON.stringify(received.filter((r) => r.path === pagePath).map((r) => r.signature)))

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-testid="page-updates-open"]')`, 15000)
      await openPanel()
      check('★ 다시 열면 "설정됨" · 키는 보이지 않는다',
        await waitFor(`(document.querySelector('${ITEM} [data-testid="page-webhook-sign-state"]')?.textContent ?? '').startsWith('서명 키 설정됨')
            && !document.querySelector('${ITEM} [data-testid="page-webhook-key-box"]') && !(document.body?.textContent ?? '').includes('${pageKey1}')`, 8000),
        String(await textOf(ITEM)))

      await clickSelector(`${ITEM} [data-testid="page-webhook-sign-make"]`)
      await waitFor(`/^whsec_/.test(document.querySelector('${ITEM} [data-testid="page-webhook-key"]')?.textContent ?? '')`, 8000)
      const pageKey2 = String(await textOf(`${ITEM} [data-testid="page-webhook-key"]`))
      // 같은 종류의 편집은 앞의 묶음에 합쳐질 수 있다 — 하위 페이지를 만들어 새 사건으로
      await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `서명아래${stamp}`, parentPageId: page }) })
      await runWebhookDelivery(new Date(Date.now() + 12 * 60_000), { workspaces: [workspaceId] })
      check('★ 다시 만들면 바로 바뀐다 — 새 키로는 맞고 옛 키로는 안 맞는다', pageKey2 !== pageKey1 && verified(pagePath, pageKey2) && !verified(pagePath, pageKey1),
        JSON.stringify([pageKey1 === pageKey2, verified(pagePath, pageKey2), verified(pagePath, pageKey1)]))

      // ② DB automation 의 웹훅 액션
      const db = (await api('POST', '/databases', { name: `서명 표 ${stamp}` })).body.database
      const ds = db.dataSourceId
      const qty = (await api('POST', `/data-sources/${ds}/properties`, { name: '수량', type: 'number' })).body.property.id
      const row = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [] })).body.row.id
      const autoPath = `/sign-auto-${stamp}`
      const auto = (await api('POST', `/data-sources/${ds}/automations`, {
        name: `서명 ${stamp}`,
        triggers: [{ type: 'property_edited', propertyId: qty }],
        actions: [{ type: 'send_webhook', config: { v: 1, url: `http://127.0.0.1:${HOOK_PORT}${autoPath}`, headers: [], properties: [qty] } }],
      })).body.automation
      const AEDITOR = '[data-testid="db-automation-editor"]'
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-automations-button"]')`, 15000)
      await clickSelector('[data-testid="db-automations-button"]')
      const AITEM = `[data-testid="db-automation-item"][data-automation-id="${auto?.id}"]`
      await waitFor(`!!document.querySelector('${AITEM}')`, 8000)
      await clickSelector(`${AITEM} [data-testid="db-automation-edit"]`)
      await waitFor(`!!document.querySelector('${AEDITOR} [data-testid="db-automation-webhook-sign-make"]')`, 8000)
      check('★ 웹훅 액션에 "서명 키 없음" · "서명 키 만들기"',
        (await textOf(`${AEDITOR} [data-testid="db-automation-webhook-sign-state"]`)) === '서명 키 없음'
          && (await textOf(`${AEDITOR} [data-testid="db-automation-webhook-sign-make"]`)) === '서명 키 만들기')
      await clickSelector(`${AEDITOR} [data-testid="db-automation-webhook-sign-make"]`)
      const autoShown = await waitFor(`/^whsec_[A-Za-z0-9_-]{43}$/.test(document.querySelector('${AEDITOR} [data-testid="db-automation-webhook-key"]')?.textContent ?? '')`, 8000)
      const autoKey = String(await textOf(`${AEDITOR} [data-testid="db-automation-webhook-key"]`))
      check('★ 만들면 키가 한 번 보이고 상태가 "설정됨"으로 바뀐다',
        autoShown && (await waitFor(`(document.querySelector('${AEDITOR} [data-testid="db-automation-webhook-sign-state"]')?.textContent ?? '').startsWith('서명 키 설정됨')`, 5000)),
        autoKey)
      // 저장하지 않고 닫아도 키는 서버에 있다 · 읽기 API 에는 키가 없다
      await clickSelector(`${AEDITOR} [data-testid="db-automation-editor-cancel"]`)
      await waitFor(`!document.querySelector('${AEDITOR}')`, 3000)
      const autoList = JSON.stringify((await api('GET', `/data-sources/${ds}/automations`)).body)
      check('★ 읽기 API 는 키를 돌려주지 않는다 — 만든 날만(자동화)', !autoList.includes(autoKey) && autoList.includes('"signedAt":"'), autoList.slice(0, 200))

      await api('PATCH', `/rows/${row}`, { cells: [{ propertyId: qty, value: { type: 'number', number: 3 } }] })
      await runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [workspaceId] })
      await runAutomationWebhooks(new Date(Date.now() + 20_000), { workspaces: [workspaceId] })
      check('★ 받는 서버가 받은 바이트 그대로 서명을 검증해 맞는다(자동화 웹훅)', verified(autoPath, autoKey),
        JSON.stringify(received.filter((r) => r.path === autoPath).map((r) => r.signature)))

      await clickSelector(`${AITEM} [data-testid="db-automation-edit"]`)
      await waitFor(`!!document.querySelector('${AEDITOR} [data-testid="db-automation-webhook-sign-state"]')`, 8000)
      check('★ 다시 열면 "설정됨" · 키는 보이지 않는다(자동화)',
        (await textOf(`${AEDITOR} [data-testid="db-automation-webhook-sign-state"]`))?.startsWith('서명 키 설정됨')
          && !(await evaluate(`!!document.querySelector('${AEDITOR} [data-testid="db-automation-webhook-key"]')`))
          && !(await evaluate(`(document.body?.textContent ?? '').includes('${autoKey}')`)),
        String(await textOf(AEDITOR)).slice(0, 300))
      await clickSelector(`${AEDITOR} [data-testid="db-automation-editor-cancel"]`)
    } finally {
      if (savedAllow === undefined) delete process.env.OUTBOUND_ALLOW_HOSTS
      else process.env.OUTBOUND_ALLOW_HOSTS = savedAllow
      receiver.closeAllConnections()
      await new Promise((r) => receiver.close(() => r()))
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
