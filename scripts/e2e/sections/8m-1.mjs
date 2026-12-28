import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export default async function run(e2e) {
  const { BASE, check, clickSelector, evaluate, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('가져오기 — 마크다운 · 텍스트 (8m-1 · F-09-12)')) { try {
    // 사이드바의 "가져오기" → 창 → 파일 둘(마크다운 · 텍스트) → 가져온 페이지의 링크와 옮기지 못한 것(표) → 링크로 연 페이지의 제목과 본문.
    // 받지 않는 형식은 무엇이 왜인지 말하고 아무것도 남기지 않는다. 파일은 임시 폴더에 쓴다.
    const x = String(Date.now()).slice(-7)
    const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-import-'))
    const md = join(dir, `회의록-${x}.md`)
    const txt = join(dir, `메모-${x}.txt`)
    const docx = join(dir, `문서-${x}.docx`)
    writeFileSync(md, `# 가져온 회의록 ${x}\n\n- [x] 끝난 일 ${x}\n\n| 칸 | 값 |\n|---|---|\n| 가 | 나 |\n`)
    writeFileSync(txt, `메모 첫 문단 ${x}\n\n메모 둘째 문단`)
    writeFileSync(docx, 'not really a docx')
    const DIALOG = '[data-testid="import-dialog"]'
    const setFiles = async (paths) => {
      await send('DOM.enable')
      const rootId = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const node = (await send('DOM.querySelector', { nodeId: rootId, selector: '[data-testid="import-files"]' })).nodeId
      await send('DOM.setFileInputFiles', { files: paths, nodeId: node })
    }
    const openDialog = async () => {
      for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('${DIALOG}')`)); i += 1) {
        await clickSelector('[data-testid="sidebar-import"]')
        await waitFor(`!!document.querySelector('${DIALOG}')`, 1500)
      }
    }

    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      await waitFor(`!!document.querySelector('[data-testid="sidebar-import"]')`, 15000)
      await openDialog()
      await setFiles([docx])
      await waitFor(`document.querySelector('[data-testid="import-submit"]')?.disabled === false`, 5000)
      await clickSelector('[data-testid="import-submit"]')
      check('★ 받지 않는 형식은 무엇이 왜인지 말한다(서버가 거른다 — 고르개의 accept 를 건너뛰어도)',
        await waitFor(`(document.querySelector('[data-testid="import-error"]')?.textContent ?? '').includes('문서-${x}.docx')`, 10000),
        String(await evaluate(`document.querySelector('[data-testid="import-error"]')?.textContent ?? null`)))

      await setFiles([md, txt])
      await waitFor(`(document.querySelector('[data-testid="import-submit"]')?.textContent ?? '').includes('2개')`, 5000)
      await clickSelector('[data-testid="import-submit"]')
      const titles = () => evaluate(`[...document.querySelectorAll('[data-testid="import-page-link"]')].map((a) => a.textContent)`)
      check('★ 두 파일 → 두 페이지 — 제목은 # 제목 · 파일 이름',
        (await waitFor(`document.querySelectorAll('[data-testid="import-page-link"]').length === 2`, 15000))
          && JSON.stringify(await titles()) === JSON.stringify([`가져온 회의록 ${x}`, `메모-${x}`]),
        JSON.stringify(await titles()))
      // 표는 이제 표로 옮긴다(Phase 2 1d-3) — 잃은 것으로 말하지 않는다.
      check('표는 옮기지 못한 것이 아니다(1d-3)', !String(await evaluate(`document.querySelector('[data-testid="import-losses"]')?.textContent ?? ''`)).includes('표'))

      await clickSelector('[data-testid="import-page-link"]')
      check('★ 링크로 연 페이지 — 제목과 본문(할 일 · 표는 표로 — 1d-3)',
        await waitFor(`document.querySelector('[aria-label="페이지 제목"]')?.value === ${JSON.stringify(`가져온 회의록 ${x}`)}
            && (document.querySelector('.blk-editor')?.textContent ?? '').includes('끝난 일 ${x}')
            && JSON.stringify([...document.querySelectorAll('.blk-editor .blk-table tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent))) === JSON.stringify([['칸', '값'], ['가', '나']])`, 15000),
        String(await evaluate(`document.querySelector('.blk-editor')?.textContent?.slice(0, 120) ?? null`)))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
