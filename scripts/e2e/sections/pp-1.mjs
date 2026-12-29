import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickOn, createUser, evaluate, joinAs, json, pageMentionRun, resolveSessionContext, savePageBody, sectionIf,
    sectionThrew, send, session, snap, src, textRun, waitFor, loadPageBody,
  } = e2e

  if (sectionIf('PDF 하위 페이지 (PP-1 · F-09-14)')) { try {
    // 범위 · 차례 · 링크 규칙은 `print.db.test.ts` 가 본다. 여기서는 창에서 PDF(인쇄)의 "하위 페이지 포함"을 켜고 숨은 iframe 의 문서를 보는 길과, ZIP 의 체크와
    // 값이 섞이지 않는 것, 진짜 인쇄(`Page.printToPDF`)의 쪽 수, 100쪽 넘는 거부를 본다. 인쇄 대화상자는 띄우지 않는다. 내려받기 몫(사용자당 10분 10번)은
    // 이 절의 사용자만 쓴다.
    const stamp = Date.now()
    const boss = await joinAs(e2e.workspaceId, await createUser(`PP-1 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `PP-1 ${stamp}` }) })).json()).workspaceId
    const resolved = await resolveSessionContext(boss.token, ws)
    if (!resolved.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolved.reason}`)
    const bossCtx = resolved.context
    const newPage = async (title, parentPageId) =>
      (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title, ...(parentPageId ? { parentPageId } : {}) }) })).json()).page.id
    const titles = { root: `보고서 ${stamp}`, first: `첫째 장 ${stamp}`, grand: `첫째의 부록 ${stamp}`, second: `둘째 장 ${stamp}` }
    const root = await newPage(titles.root)
    const first = await newPage(titles.first, root)
    const grand = await newPage(titles.grand, first)
    await newPage(titles.second, root)
    const body = await loadPageBody(bossCtx, root)
    const saved = await savePageBody(bossCtx, root, {
      blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('부록은 '), pageMentionRun(grand)], properties: {}, format: {}, children: [] }, ...body.doc.blocks],
    }, { expectedVersion: body.version })
    check('하위 페이지 셋(손자 하나)과 손자 멘션이 든 페이지를 준비했다', saved.ok, JSON.stringify(saved))

    const stub = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => { const log = () => { try { (window.top.__printLog = window.top.__printLog || []).push(location.pathname) } catch (e) {} }; window.print = log })()`,
    })
    const panelText = () => evaluate(`document.querySelector('[data-testid="export-panel"]')?.textContent ?? '(패널 없음)'`)
    const openPanel = async (pageId) => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}/${pageId}` })
      await waitFor(`!!document.querySelector('[data-testid="export-button"]')`, 15000)
      for (let i = 0; i < 5; i += 1) {
        await clickOn('[data-testid="export-button"]')
        if (await waitFor(`!!document.querySelector('[data-testid="export-format-print"]')`, 5000)) return true
      }
      return false
    }
    const checkedOf = (testid) => evaluate(`document.querySelector('[data-testid="${testid}"]')?.checked ?? null`)
    const pick = async (format) => {
      await clickOn(`[data-testid="export-format-${format}"]`)
      await waitFor(format === 'print' ? `!!document.querySelector('[data-testid="export-print"]')` : `!!document.querySelector('[data-testid="export-subpages"]')`, 5000)
    }
    const frameDoc = `document.querySelector('[data-testid="export-print-frame"]')?.contentDocument`
    const frameH1s = () => evaluate(`JSON.stringify([...(${frameDoc}?.querySelectorAll('h1') ?? [])].map((h) => h.textContent))`)
    // 인쇄를 누르고 새 문서가 설 때까지 — 앞의 iframe 은 누를 때 치워진다
    const print = async (expected) => {
      await evaluate(`window.__printLog = []`)
      await clickOn('[data-testid="export-print"]')
      await waitFor(`(window.__printLog ?? []).length === 1`, 20000)
      return (await frameH1s()) === JSON.stringify(expected)
    }
    const exported = async () => {
      const { withReadTransaction } = await import(src('db/tx.ts'))
      return withReadTransaction(async (tx) => (await tx.queryOne(`SELECT count(*)::int AS n FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.exported'`, [ws])).n)
    }

    try {
      await browseAs(boss.token)
      check('내보내기 창이 선다', await openPanel(root), await panelText())
      await pick('print')
      check('★ PDF(인쇄)에도 "하위 페이지 포함"이 서고 기본은 꺼짐', (await checkedOf('export-print-subpages')) === false && (await panelText()).includes('이 페이지 한 장만'), await panelText())
      check('★ 꺼진 채 인쇄하면 한 장 — 제목은 루트 하나', await print([titles.root]), await frameH1s())

      await clickOn('[data-testid="export-print-subpages"]')
      check('켜면 "하위 페이지는 새 쪽에서 시작합니다" 안내', await waitFor(`(document.querySelector('[data-testid="export-panel"]')?.textContent ?? '').includes('하위 페이지는 새 쪽에서 시작합니다')`, 5000), await panelText())
      await snap('pp1-panel.png')
      check('★ 켜고 인쇄하면 하위 페이지가 본문 차례(깊이 우선)로 이어진다', await print([titles.root, titles.first, titles.grand, titles.second]), await frameH1s())
      check('★ 하위 페이지 자리 · 손자 멘션은 문서 안 링크(#p-) · 가리키는 article 이 있다 · 스크립트 없음',
        await evaluate(`(() => { const d = ${frameDoc}; if (!d || d.querySelector('script')) return false; const links = [...d.querySelectorAll('a')].map((a) => a.getAttribute('href')); return links.includes('#p-${first}') && d.querySelector('article p a[href="#p-${grand}"]') !== null && links.every((h) => h.startsWith('#p-') && d.getElementById(h.slice(1)) !== null) })()`),
        await evaluate(`${frameDoc}?.body?.innerHTML?.slice(0, 600)`))

      // ZIP 의 체크와 값을 나눠 갖지 않는다
      await pick('markdown')
      const zipDefault = await checkedOf('export-subpages')
      await clickOn('[data-testid="export-subpages"]')
      await pick('print')
      const printKept = await checkedOf('export-print-subpages')
      await clickOn('[data-testid="export-print-subpages"]')
      await pick('markdown')
      const zipKept = await checkedOf('export-subpages')
      await pick('print')
      check('★ 형식을 오가도 ZIP(기본 켜짐)과 PDF 의 값이 섞이지 않는다', zipDefault === true && printKept === true && zipKept === false && (await checkedOf('export-print-subpages')) === false,
        JSON.stringify({ zipDefault, printKept, zipKept }))
      await clickOn('[data-testid="export-print-subpages"]')

      // 375px — 창이 화면 안에 있다
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
      const inside = await waitFor(`(() => { const r = document.querySelector('[data-testid="export-panel"]')?.getBoundingClientRect(); const c = document.querySelector('[data-testid="export-print-subpages"]')?.getBoundingClientRect(); return !!r && !!c && r.left >= 0 && r.right <= 375 && c.right <= r.right })()`, 5000)
      check('★ 375px 에서 창과 체크가 화면 안에 있다', inside, await evaluate(`JSON.stringify(document.querySelector('[data-testid="export-panel"]')?.getBoundingClientRect() ?? null)`))
      await snap('pp1-panel-375.png')
      await send('Emulation.clearDeviceMetricsOverride')

      // 진짜 인쇄 — 쪽 수가 페이지 수 이상
      await send('Page.navigate', { url: `${BASE}/api/workspaces/${ws}/export/print?root=${root}&subpages=1` })
      await waitFor(`document.querySelectorAll('article').length === 4`, 15000)
      await snap('pp1-document.png')
      const pdf = Buffer.from((await send('Page.printToPDF', {})).data, 'base64').toString('latin1')
      const pages = (pdf.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length
      check('★ PDF 의 쪽 수가 페이지 수(4) 이상 — 하위 페이지가 새 쪽에서 시작한다', pages >= 4, `쪽 ${pages}`)

      // 모르는 값은 400
      const bad = await fetch(`${BASE}/api/workspaces/${ws}/export/print?root=${root}&subpages=2`, { headers: asBoss })
      check('subpages=2 는 400 invalid_query', bad.status === 400 && (await bad.json()).error === 'invalid_query', String(bad.status))

      // 101쪽 — 거부 문구 · 422 · 감사 로그가 늘지 않는다
      const big = await newPage(`큰 묶음 ${stamp}`)
      for (let i = 0; i < 100; i += 1) await newPage(`쪽 ${i}`, big)
      const before = await exported()
      await openPanel(big)
      await pick('print')
      await clickOn('[data-testid="export-print-subpages"]')
      await clickOn('[data-testid="export-print"]')
      check('★ 100쪽이 넘으면 인쇄 대신 문구가 서고 iframe 은 없다',
        (await waitFor(`(document.querySelector('[data-testid="export-error"]')?.textContent ?? '').includes('페이지가 모두 100개를 넘어')`, 20000))
          && (await evaluate(`!document.querySelector('[data-testid="export-print-frame"]')`)),
        await panelText())
      await snap('pp1-too-many.png')
      const refused = await fetch(`${BASE}/api/workspaces/${ws}/export/print?root=${big}&subpages=1`, { headers: asBoss })
      const after = await exported()
      check('★ 라우트는 422 too_many_pages 이고 거부는 감사 로그를 남기지 않는다(앞의 성공은 남았다)',
        refused.status === 422 && (await refused.json()).error === 'too_many_pages' && before >= 3 && after === before, JSON.stringify({ status: refused.status, before, after }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: stub.identifier }).catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
