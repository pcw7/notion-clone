import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export default async function run(e2e) {
  const {
    BASE, block, check, clickSelector, createPage, ctx, evaluate, readBody, savePageBody, sectionIf, sectionThrew, send, setDark, snap, src,
    waitFor, workspaceId,
  } = e2e

  if (sectionIf('HTML 가져오기 (HI-1 · F-09-12)')) { try {
    // 낱 HTML 파일을 들여 열어 본다 → 잃은 것의 안내 → 우리 HTML 내보내기 ZIP 을 들여 하위 페이지까지 본다.
    const x = String(Date.now()).slice(-7)
    const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-html-'))
    const htmlPath = join(dir, `회의-${x}.html`)
    writeFileSync(htmlPath, [
      '<!doctype html><html><head><title>무시</title><style>p{color:red}</style></head><body>',
      `<h1>HTML 회의 ${x}</h1><h2>안건</h2><p><b>굵은</b> 글과 <a href="https://example.com/">링크</a></p>`,
      '<ul><li><input type="checkbox" checked> 끝난 일</li></ul><details><summary>접기</summary><p>접힌 글</p></details>',
      '<aside>💡 주의</aside><pre><code class="language-js">const a = 1</code></pre>',
      '<table><tr><th>이름</th><th>수</th></tr><tr><td>가</td><td>1</td></tr></table>',
      '<p><a href="javascript:alert(1)">위험한 링크</a></p><iframe src="https://example.com/"></iframe><script>document.title = "x"</script>',
      '</body></html>',
    ].join('\n'))
    const DIALOG = '[data-testid="import-dialog"]'
    const narrow = async (on) => {
      if (on) await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 900, deviceScaleFactor: 1, mobile: false })
      else await send('Emulation.clearDeviceMetricsOverride')
      await waitFor(on ? 'innerWidth === 375' : 'innerWidth > 600', 10000)
      await evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))')
    }
    const photograph = async (name) => {
      await snap(`hi1-${name}.png`)
      await setDark(true)
      await snap(`hi1-${name}-dark.png`)
      await setDark(false)
      await narrow(true)
      await snap(`hi1-${name}-375.png`)
      await narrow(false)
    }
    /** 사이드바의 "가져오기"로 파일 하나를 들인다 — 결과의 링크들 `[제목, id]`. */
    const importOne = async (path, count) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      await waitFor(`!!document.querySelector('[data-testid="sidebar-import"]')`, 15000)
      for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('${DIALOG}')`)); i += 1) {
        await clickSelector('[data-testid="sidebar-import"]')
        await waitFor(`!!document.querySelector('${DIALOG}')`, 1500)
      }
      await send('DOM.enable')
      const rootId = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const node = (await send('DOM.querySelector', { nodeId: rootId, selector: '[data-testid="import-files"]' })).nodeId
      await send('DOM.setFileInputFiles', { files: [path], nodeId: node })
      await waitFor(`document.querySelector('[data-testid="import-submit"]')?.disabled === false`, 5000)
      await clickSelector('[data-testid="import-submit"]')
      await waitFor(`document.querySelectorAll('[data-testid="import-page-link"]').length === ${count}`, 20000)
      return new Map(await evaluate(`[...document.querySelectorAll('[data-testid="import-page-link"]')].map((a) => [a.textContent, a.dataset.pageId])`))
    }
    const shape = `[...document.querySelectorAll('.blk-editor .blk')].map((el) =>
        [...el.classList].find((c) => c.startsWith('blk-') && c !== 'blk') ?? 'p')`

    try {
      const single = await importOne(htmlPath, 1)
      check('HTML 파일 하나 → 첫 h1 이 제목인 페이지', single.has(`HTML 회의 ${x}`), JSON.stringify([...single.keys()]))
      const losses = await evaluate(`document.querySelector('[data-testid="import-losses"]')?.textContent ?? ''`)
      check('★ 옮기지 못한 것(끼워 넣기 · 위험한 링크)을 말한다', losses === '옮기지 못한 것: 끼워 넣은 화면 · 입력칸 1개 · 링크(글자만 남김) 1개', losses)
      await photograph('dialog')

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${single.get(`HTML 회의 ${x}`)}` })
      const text = `document.querySelector('.blk-editor')?.textContent ?? ''`
      check('★ 본문 — 제목 · 글 · 할 일 · 토글 · 콜아웃 · 코드 · 표의 글이 있고 스크립트 · 스타일의 글은 없다',
        await waitFor(`['안건', '굵은 글과 링크', '끝난 일', '접기', '주의', 'const a = 1', '이름', '위험한 링크'].every((t) => (${text}).includes(t))
            && !(${text}).includes('document.title') && !(${text}).includes('color:red')`, 15000),
        String(await evaluate(text)).slice(0, 400))
      check('★ 블록의 꼴 — h2 는 한 단 올라 제목 1 · 표 · 안전한 링크만',
        await waitFor(`(document.querySelector('.blk-editor .blk-heading_1')?.textContent ?? '').includes('안건') && !!document.querySelector('.blk-editor table')
            && !!document.querySelector('.blk-editor a[href="https://example.com/"]') && !document.querySelector('.blk-editor a[href^="javascript"]')`, 10000),
        JSON.stringify(await evaluate(shape)))
      await photograph('page')

      // ── 우리 HTML 내보내기 ZIP ──
      const parent = await createPage({ title: `HTML 원본 ${x}` })
      const child = await createPage({ parentPageId: parent, title: `HTML 아이 ${x}` })
      const childBody = await readBody(child)
      await savePageBody(ctx, child, { blocks: [block(randomUUID(), 'paragraph', `아이의 글 ${x}`)] }, { expectedVersion: childBody.version })
      const parentBody = await readBody(parent)
      await savePageBody(ctx, parent, {
        blocks: [block(randomUUID(), 'heading_1', `큰 제목 ${x}`), block(randomUUID(), 'quote', `인용 ${x}`), ...parentBody.doc.blocks],
      }, { expectedVersion: parentBody.version })
      const { importFiles } = await import(src('import/import.ts'))
      const table = await importFiles(ctx, [{ name: `HTML 표 ${x}.csv`, bytes: new TextEncoder().encode('이름,수\n회의,3') }], { parentPageId: parent })
      check('백업에 넣을 데이터베이스를 만들었다', table.ok, JSON.stringify(table))
      // 내려받기 라우트와 같은 코드를 바로 부른다 — 사용자당 10분에 10번(EX-1)인 몫을 다른 내보내기 절과 나눠 쓰지 않는다
      const { exportZipStream, prepareExport } = await import(src('export/download.ts'))
      const ready = await prepareExport(ctx, { kind: 'page', rootId: parent }, { format: 'html' })
      check('HTML 백업 ZIP 을 만들었다', ready.ok, JSON.stringify(ready.ok ? ready.value.plan.entries.map((e) => e.path) : ready))
      const chunks = []
      for await (const chunk of exportZipStream(ctx, ready.value.plan)) chunks.push(chunk)
      const zipPath = join(dir, `백업-${x}.zip`)
      writeFileSync(zipPath, Buffer.concat(chunks))

      const pages = await importOne(zipPath, 3)
      check('★ 우리 HTML 백업 ZIP — 페이지와 하위 페이지가 살아난다', pages.has(`HTML 원본 ${x}`) && pages.has(`HTML 아이 ${x}`), JSON.stringify([...pages.keys()]))
      const notice = await evaluate(`document.querySelector('[data-testid="import-notice"]')?.textContent ?? ''`)
      check('★ 데이터베이스는 하나다 — 표 문서가 페이지가 되지 않는다',
        pages.has(`🗃️ HTML 표 ${x}`) && !pages.has(`HTML 표 ${x}`) && notice === '2개 페이지와 1개 데이터베이스(행 1개)를 가져왔습니다.', notice)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pages.get(`HTML 원본 ${x}`)}` })
      check('★ 본문 — 제목 블록 · 인용 · 하위 페이지의 참조',
        await waitFor(`(() => { const e = document.querySelector('.blk-editor'); return !!e && e.textContent.includes('큰 제목 ${x}') && e.textContent.includes('인용 ${x}')
            && (e.querySelector('.blk-page-ref')?.textContent ?? '').includes('HTML 아이 ${x}') })()`, 15000),
        JSON.stringify(await evaluate(shape)))
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pages.get(`HTML 아이 ${x}`)}` })
      check('★ 하위 페이지의 본문',
        await waitFor(`(document.querySelector('.blk-editor')?.textContent ?? '').includes('아이의 글 ${x}')`, 15000),
        String(await evaluate(`document.querySelector('.blk-editor')?.textContent ?? ''`)).slice(0, 200))
    } finally {
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      rmSync(dir, { recursive: true, force: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
