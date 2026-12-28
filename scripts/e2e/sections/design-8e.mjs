import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const { authed, BASE, check, evaluate, saveBody, sectionIf, sectionThrew, send, textRun, waitFor, workspaceId } = e2e

  if (sectionIf('디자인 — 블록 배경색 (디자인-8e)')) { try {
    // 블록 배경색 9색은 노션 --c-<색>BacSec 의 밝은 · 어두운 값이다 — 파랑 #e5f2fc / #233850 · 빨강 #fce9e7 / #502c29. 테마는 `<html>` 의 속성만 바꾼다.
    const stamp = Date.now()
    const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `배경색 ${stamp}` }) })).json()).page.id
    const ids = { blue: randomUUID(), red: randomUUID() }
    await saveBody(page, { blocks: [
      { id: ids.blue, type: 'paragraph', title: [textRun('파란 배경')], properties: {}, format: { block_color: 'blue_background' }, children: [] },
      { id: ids.red, type: 'paragraph', title: [textRun('빨간 배경')], properties: {}, format: { block_color: 'red_background' }, children: [] },
    ] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`!!document.querySelector('[data-block-id="${ids.red}"] > [data-block-type]')`, 15000)
    const read = `(() => ({
        blue: getComputedStyle(document.querySelector('[data-block-id="${ids.blue}"] > [data-block-type]')).backgroundColor,
        red: getComputedStyle(document.querySelector('[data-block-id="${ids.red}"] > [data-block-type]')).backgroundColor,
      }))()`
    const was = await evaluate(`document.documentElement.dataset.theme ?? null`)
    await evaluate(`(() => { document.documentElement.dataset.theme = 'light'; return true })()`)
    const light = await evaluate(read)
    await evaluate(`(() => { document.documentElement.dataset.theme = 'dark'; return true })()`)
    const dark = await evaluate(read)
    await evaluate(`(() => { const w = ${JSON.stringify(was)}; if (w === null) delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = w; return true })()`)
    check('★ 블록 배경색 — 파랑 #e5f2fc / #233850 · 빨강 #fce9e7 / #502c29(노션 BacSec)',
      light.blue === 'rgb(229, 242, 252)' && light.red === 'rgb(252, 233, 231)' && dark.blue === 'rgb(35, 56, 80)' && dark.red === 'rgb(80, 44, 41)',
      JSON.stringify({ light, dark }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
