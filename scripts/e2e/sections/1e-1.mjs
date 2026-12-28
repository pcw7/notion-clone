import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, key, MOD, paragraphOf, readBody, saveBody, sectionIf, sectionThrew, send, SHIFT, typeText, waitFor,
    workspaceId,
  } = e2e

  if (sectionIf('블록 색 — / 명령 · 마지막 색 (Phase 2 1e-1 · F-01-21)')) { try {
    const toPlainTextOfFirst = (body) => (body.doc.blocks[0]?.title ?? []).map((r) => r.plain_text ?? '').join('')
    // 줄 끝에서 `/빨강 배경` → 그 블록 전체가 빨강 배경. 다른 줄에서 Ctrl/Cmd+Shift+H → 마지막으로 쓴 색(빨강 배경)이 그 블록에.
    // 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const cPage = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, {
      method: 'POST', headers: authed, body: JSON.stringify({ title: `블록 색 ${stamp}` }),
    })).json()).page.id
    const cz = { first: randomUUID(), second: randomUUID() }
    await saveBody(cPage, { blocks: [paragraphOf(cz.first, '색 줄'), paragraphOf(cz.second, '다른 줄')] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${cPage}` })
    await waitFor(`!!document.querySelector('[data-block-id="${cz.second}"] p') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
    const colorOnServer = async (id, want) => {
      let got = null
      for (let i = 0; i < 60; i += 1) {
        const block = (await readBody(cPage)).doc.blocks.find((b) => b.id === id)
        got = block?.format?.block_color ?? null
        if (got === want) return [true, got]
        await sleep(150)
      }
      return [false, got]
    }
    const caretAtEnd = async (id) => {
      let inside = false
      for (let i = 0; i < 20 && !inside; i += 1) {
        await clickSelector(`[data-block-id="${id}"] p`)
        inside = await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${id}"]')?.contains(window.getSelection()?.anchorNode ?? null)`, 500)
      }
      await key('End')
      return inside
    }

    check('전제 — 첫 줄 끝에 캐럿', await caretAtEnd(cz.first))
    // 메뉴는 쿼리의 공백에서 닫힌다(F-01-04 의 종료 조건) — 이름은 붙여 친다(`/제목1` 과 같다).
    await typeText(' /')
    await typeText('빨강배경')
    await waitFor(`!!document.querySelector('[role="listbox"][aria-label="블록 삽입"]')`, 3000)
    await key('Enter')
    check('★ /빨강배경 — 그 블록 전체가 빨강 배경으로 그려진다',
      await waitFor(`document.querySelector('[data-block-id="${cz.first}"] > [data-block-type]')?.getAttribute('data-color') === 'red_background'`, 3000))
    const [painted, paintedGot] = await colorOnServer(cz.first, 'red_background')
    check('★ 서버 — format.block_color · 쳐 둔 /쿼리는 지워졌다', painted && toPlainTextOfFirst(await readBody(cPage)) === '색 줄 ', String(paintedGot))

    check('전제 — 둘째 줄 끝에 캐럿', await caretAtEnd(cz.second))
    await key('h', MOD | SHIFT)
    const [again, againGot] = await colorOnServer(cz.second, 'red_background')
    check('★ Ctrl/Cmd+Shift+H — 마지막으로 쓴 색이 그 블록에', again, String(againGot))
    await sleep(1000)
  } catch (thrown) { await sectionThrew(thrown) } }
}
