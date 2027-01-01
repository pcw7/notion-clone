import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export default async function run(e2e) {
  const { BASE, check, clickSelector, evaluate, sectionIf, sectionThrew, send, setDark, snap, src, waitFor, workspaceId } = e2e

  if (sectionIf('Word 문서 가져오기 (WD-1 · F-09-12)')) { try {
    // 코드로 지은 docx 를 들여 열어 본다 → 잃은 것의 안내 → 읽을 수 없는 docx 의 까닭.
    const x = String(Date.now()).slice(-7)
    const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-docx-'))
    const { cell, docxBytes, listed, picture, row, styled, wp, wr } = await import(src('testing/docx-fixtures.ts'))
    // 1×1 PNG — 화면에 실제로 그려지는 그림
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const docPath = join(dir, `보고-${x}.docx`)
    writeFileSync(docPath, docxBytes({
      body: styled('Title', `워드 보고 ${x}`) + styled('1', '안건') +
        wp(wr('굵은', '<w:b/>') + wr(' 글과 ') + `<w:hyperlink r:id="l">${wr('링크')}</w:hyperlink>` + '<w:r><w:footnoteReference w:id="1"/></w:r>' + '<w:r><w:commentReference w:id="0"/></w:r>') +
        listed(1, 0, '글머리') + listed(1, 1, '안쪽') + listed(2, 0, '번호') +
        `<w:tbl>${row(cell(wp(wr('이름'))) + cell(wp(wr('수'))), '<w:tblHeader/>')}${row(cell(wp(wr('가'))) + cell(wp(wr('1'))))}</w:tbl>` +
        wp(picture('i')),
      rels: [{ id: 'l', target: 'https://example.com/', external: true }, { id: 'i', target: 'media/image1.png' }],
      footnotes: [[1, wp(wr('각주의 글'))]],
      parts: [['word/media/image1.png', png]],
    }))
    const badPath = join(dir, `잠김-${x}.docx`)
    writeFileSync(badPath, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
    const DIALOG = '[data-testid="import-dialog"]'
    const narrow = async (on) => {
      if (on) await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 900, deviceScaleFactor: 1, mobile: false })
      else await send('Emulation.clearDeviceMetricsOverride')
      await waitFor(on ? 'innerWidth === 375' : 'innerWidth > 600', 10000)
      await evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))')
    }
    const photograph = async (name) => {
      await snap(`wd1-${name}.png`)
      await setDark(true)
      await snap(`wd1-${name}-dark.png`)
      await setDark(false)
      await narrow(true)
      await snap(`wd1-${name}-375.png`)
      await narrow(false)
    }
    /** 사이드바의 "가져오기"에 파일 하나를 골라 보낸다. */
    const submit = async (path) => {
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
    }

    try {
      await submit(badPath)
      check('★ 암호 · 옛 형식의 문서는 까닭을 말하는 거부',
        await waitFor(`(document.querySelector('${DIALOG}')?.textContent ?? '').includes('암호가 걸렸거나 옛 형식(.doc)')`, 15000),
        String(await evaluate(`document.querySelector('${DIALOG}')?.textContent ?? ''`)).slice(0, 300))

      await submit(docPath)
      await waitFor(`document.querySelectorAll('[data-testid="import-page-link"]').length === 1`, 30000)
      const [title, pageId] = await evaluate(`[...document.querySelectorAll('[data-testid="import-page-link"]')].map((a) => [a.textContent, a.dataset.pageId])[0]`)
      check('Word 파일 하나 → "제목" 스타일이 제목인 페이지', title === `워드 보고 ${x}`, title)
      const losses = await evaluate(`document.querySelector('[data-testid="import-losses"]')?.textContent ?? ''`)
      check('★ 옮기지 못한 것(주석)을 말한다', losses === '옮기지 못한 것: 주석 1개', losses)
      await photograph('dialog')

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      const text = `document.querySelector('.blk-editor')?.textContent ?? ''`
      check('★ 본문 — 제목 · 글 · 목록 · 표 · 각주의 글',
        await waitFor(`['안건', '굵은 글과 링크[1]', '글머리', '안쪽', '번호', '이름', '각주의 글'].every((t) => (${text}).includes(t))`, 15000),
        String(await evaluate(text)).slice(0, 400))
      check('★ 블록의 꼴 — 제목 1 · 표 · 링크 · 올린 그림이 그려진다',
        await waitFor(`(() => { const e = document.querySelector('.blk-editor'); const img = e?.querySelector('img')
            return (e?.querySelector('.blk-heading_1')?.textContent ?? '').includes('안건') && !!e.querySelector('table')
              && !!e.querySelector('a[href="https://example.com/"]') && !!img && img.complete && img.naturalWidth === 1 })()`, 15000),
        String(await evaluate(`document.querySelector('.blk-editor')?.innerHTML ?? ''`)).slice(0, 600))
      await photograph('page')
    } finally {
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      rmSync(dir, { recursive: true, force: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
