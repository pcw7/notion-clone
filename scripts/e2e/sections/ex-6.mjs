import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickOn, createUser, evaluate, joinAs, json, loadPageBody, resolveSessionContext, savePageBody, sectionIf,
    sectionThrew, send, session, setDark, snap, src, textRun, waitFor,
  } = e2e

  if (sectionIf('HTML 내보내기의 댓글 (EX-6 · F-09-14)')) { try {
    // 권한 · 멘션 · 제안 스레드는 `download-comments.db.test.ts` · 이스케이프와 번호는 `html.test.ts` 가 본다. 여기서는 창의 "댓글 포함"(HTML 에만 ·
    // 기본 꺼짐)과 내려받는 링크, 그 ZIP 의 HTML 을 브라우저로 열어 번호 링크가 오가는 것, 감사 로그를 본다. 내려받기 몫은 이 절의 사용자만 쓴다.
    const stamp = Date.now()
    const boss = await joinAs(e2e.workspaceId, await createUser(`EX-6 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const post = async (url, body) => (await fetch(`${BASE}${url}`, { method: 'POST', headers: asBoss, body: JSON.stringify(body) })).json()
    const ws = (await post('/api/workspaces', { name: `EX-6 ${stamp}` })).workspaceId
    const resolved = await resolveSessionContext(boss.token, ws)
    if (!resolved.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolved.reason}`)
    const page = (await post(`/api/workspaces/${ws}/pages`, { title: `회의록 ${stamp}` })).page.id
    const blockId = randomUUID()
    const body = await loadPageBody(resolved.context, page)
    const saved = await savePageBody(resolved.context, page, {
      blocks: [
        { id: blockId, type: 'paragraph', title: [textRun('가격은 만 원으로 한다')], properties: {}, format: {}, children: [] },
        ...body.doc.blocks,
      ],
    }, { expectedVersion: body.version })
    const discussions = `/api/workspaces/${ws}/pages/${page}/discussions`
    const onBlock = await post(discussions, { action: 'open', blockId, richText: [textRun('만 원은 너무 싸지 않나요? <b>태그</b>')] })
    await post(`/api/workspaces/${ws}/discussions`, { action: 'reply', discussionId: onBlock.discussionId, richText: [textRun('원가를 다시 보겠습니다')] })
    const onPage = await post(discussions, { action: 'open', richText: [textRun('회의 날짜를 옮깁시다')] })
    await post(`/api/workspaces/${ws}/discussions`, { action: 'resolve', discussionId: onPage.discussionId })
    check('본문 블록의 스레드(답글 하나)와 해결한 페이지 스레드를 준비했다', saved.ok && onBlock.ok === true && onPage.ok === true, JSON.stringify({ saved, onBlock, onPage }))

    const panelText = () => evaluate(`document.querySelector('[data-testid="export-panel"]')?.textContent ?? '(패널 없음)'`)
    const checkbox = () => evaluate(`document.querySelector('[data-testid="export-comments"]')?.checked ?? null`)
    const href = () => evaluate(`document.querySelector('[data-testid="export-download"]')?.getAttribute('href') ?? ''`)
    const ready = (part) => waitFor(`(document.querySelector('[data-testid="export-download"]')?.getAttribute('href') ?? '').includes(${JSON.stringify(part)})`, 15000)
    const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-export-comments-'))
    try {
      await browseAs(boss.token)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/${page}` })
      await waitFor(`!!document.querySelector('[data-testid="export-button"]')`, 15000)
      let opened = false
      for (let i = 0; i < 5 && !opened; i += 1) {
        await clickOn('[data-testid="export-button"]')
        opened = await waitFor(`!!document.querySelector('[data-testid="export-format-html"]')`, 5000)
      }
      check('내보내기 창이 선다', opened, await panelText())
      check('★ 기본(Markdown)에는 "댓글 포함"이 없다', (await checkbox()) === null, await panelText())
      await clickOn('[data-testid="export-format-print"]')
      await waitFor(`!!document.querySelector('[data-testid="export-print"]')`, 5000)
      check('PDF(인쇄)에도 없다', (await checkbox()) === null, await panelText())
      await clickOn('[data-testid="export-format-html"]')
      check('★ HTML 을 고르면 "댓글 포함"이 서고 기본은 꺼짐 · 링크에 comments 가 없다', (await ready('format=html')) && (await checkbox()) === false && !(await href()).includes('comments'), `${await checkbox()} ${await href()}`)
      const offHref = await href()
      await clickOn('[data-testid="export-comments"]')
      check('★ 켜면 링크에 comments=1', (await ready('comments=1')) && (await checkbox()) === true, await href())
      const onHref = await href()
      await snap('ex6-panel.png')
      await setDark(true)
      await snap('ex6-panel-dark.png')
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
      const inside = await waitFor(`(() => { const r = document.querySelector('[data-testid="export-panel"]')?.getBoundingClientRect(); const c = document.querySelector('[data-testid="export-comments"]')?.getBoundingClientRect(); return !!r && !!c && r.left >= 0 && r.right <= 375 && c.right <= r.right })()`, 5000)
      check('375px 에서 창과 체크가 화면 안에 있다', inside, await panelText())
      await snap('ex6-panel-375.png')
      await send('Emulation.clearDeviceMetricsOverride')

      const { findPython, runPythonJson } = await import(src('testing/external-tools.ts'))
      const python = findPython()
      const htmlOf = async (url, name) => {
        const res = await fetch(`${BASE}${url}`, { headers: asBoss })
        const file = join(dir, `${name}.zip`)
        writeFileSync(file, Buffer.from(await res.arrayBuffer()))
        if (python === null) return { status: res.status, text: '' }
        const zip = runPythonJson(python, [
          'import sys, json, zipfile',
          'z = zipfile.ZipFile(sys.argv[1])',
          "print(json.dumps({n: z.read(n).decode('utf-8') for n in z.namelist() if n.endswith('.html')}))",
        ].join('\n'), [file])
        return { status: res.status, text: Object.values(zip)[0] ?? '' }
      }
      const off = await htmlOf(offHref, 'off')
      const on = await htmlOf(onHref, 'on')
      check('python 으로 ZIP 을 읽었다', python !== null && off.status === 200 && on.status === 200, `${off.status} ${on.status}`)
      check('★ 끈 파일에는 댓글의 흔적이 없다', off.text.includes('가격은 만 원으로 한다') && !/댓글|class="comments"|너무 싸지/.test(off.text), off.text.slice(-400))
      check('★ 켠 파일에는 댓글 3개 · 태그는 글자 · 해결됨이 뒤 · 메일 주소 없음',
        on.text.includes('<h2>댓글 3개</h2>') && on.text.includes('&lt;b&gt;태그&lt;/b&gt;') && on.text.indexOf('해결됨') > on.text.indexOf('원가를 다시') && !/[\w.+-]+@[\w-]+\.\w+/.test(on.text),
        on.text.slice(-900))

      const opens = join(dir, 'on.html')
      writeFileSync(opens, on.text)
      await send('Page.navigate', { url: pathToFileURL(opens).href })
      await waitFor(`!!document.querySelector('section.comments')`, 10000)
      await snap('ex6-document.png')
      await clickOn('sup a[href="#댓글-1"]')
      check('★ 블록의 번호를 누르면 스레드로 간다', await waitFor(`decodeURIComponent(location.hash) === '#댓글-1' && document.getElementById('댓글-1') !== null`, 5000), await evaluate('location.hash'))
      await clickOn('#댓글-1 a[href="#댓글-자리-1"]')
      check('★ 스레드에서 블록으로 돌아간다', await waitFor(`decodeURIComponent(location.hash) === '#댓글-자리-1' && document.getElementById('댓글-자리-1')?.closest('p')?.textContent.startsWith('가격은 만 원으로 한다')`, 5000), await evaluate('location.hash'))

      const { withReadTransaction } = await import(src('db/tx.ts'))
      const audit = await withReadTransaction(async (tx) => tx.query(`SELECT metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.exported' ORDER BY occurred_at, id`, [ws]))
      check('★ 감사 로그 — 댓글을 넣은 것만 comments: true', JSON.stringify(audit.map((r) => r.metadata.comments ?? null)) === '[null,true]', JSON.stringify(audit))
      const bad = await fetch(`${BASE}/api/workspaces/${ws}/export?root=${page}&comments=1`, { headers: asBoss })
      check('markdown 에 comments=1 은 400', bad.status === 400, String(bad.status))
    } finally {
      rmSync(dir, { recursive: true, force: true })
      await setDark(false).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
