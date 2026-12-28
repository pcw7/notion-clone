import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, callJson, check, click, evaluate, key, line, MOD, saveBody, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('목차의 스크롤 스파이 (T-1 · F-01-16)')) { try {
    // 페이지를 굴려 헤딩이 기준선(창 위 30% · 160px 까지)을 지나면 목차에서 그 헤딩의 항목이 현재 위치(aria-current="location")가 된다 —
    // 늘 하나만 · 맨 위로 돌아가면 뒤의 헤딩은 현재 위치가 아니다. 정본 §3.4 [보강] 목차 ⑤. 자기 데이터를 스스로 만든다(API · 본문은 서버 함수).
    const stamp = Date.now()
    const page = (await callJson('POST', '/pages', { title: `스크롤 스파이 ${stamp}` }))?.page?.id
    const block = (type, text = '') => ({ id: randomUUID(), type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    const filler = (n, tag) => Array.from({ length: n }, (_, i) => block('paragraph', `${tag} 문단 ${i + 1} — 굴릴 만큼 길게 채운다.`))
    const toc = block('table_of_contents')
    const h = { 첫째: block('heading_1', '첫째'), 둘째: block('heading_1', '둘째'), 셋째: block('heading_1', '셋째') }
    await saveBody(page, { blocks: [toc, h['첫째'], ...filler(40, '첫째'), h['둘째'], ...filler(40, '둘째'), h['셋째'], ...filler(40, '셋째')] })
    const current = () => evaluate(`JSON.stringify([...document.querySelectorAll('a.blk-toc-link[aria-current="location"]')].map((a) => a.textContent))`)
    const scrollTo = (id) => evaluate(`document.querySelector('[data-block-id="${id}"]')?.scrollIntoView({ block: 'start' }) ?? null`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    check('전제 — 목차에 항목 셋(첫째 · 둘째 · 셋째)',
      await waitFor(`[...document.querySelectorAll('a.blk-toc-link')].map((a) => a.textContent).join(',') === '첫째,둘째,셋째'`, 15000),
      String(await evaluate(`[...document.querySelectorAll('a.blk-toc-link')].map((a) => a.textContent).join(',')`)))
    await waitHydrated('a.blk-toc-link')
    await scrollTo(h['둘째'].id)
    check('★ 둘째 헤딩까지 굴리면 목차의 "둘째" 가 현재 위치 — 하나만', await waitFor(`JSON.stringify([...document.querySelectorAll('a.blk-toc-link[aria-current="location"]')].map((a) => a.textContent)) === '["둘째"]'`, 5000), await current())
    await scrollTo(h['셋째'].id)
    check('★ 셋째까지 굴리면 "셋째"', await waitFor(`JSON.stringify([...document.querySelectorAll('a.blk-toc-link[aria-current="location"]')].map((a) => a.textContent)) === '["셋째"]'`, 5000), await current())
    await scrollTo(toc.id)
    check('맨 위로 돌아가면 둘째 · 셋째는 현재 위치가 아니다',
      await waitFor(`![...document.querySelectorAll('a.blk-toc-link[aria-current="location"]')].some((a) => a.textContent === '둘째' || a.textContent === '셋째')`, 5000),
      await current())

    // LP-2 — 스파이는 헤딩 요소를 모아 둔다. 헤딩의 DOM 이 새로 생긴 뒤(헤딩 → 문단 → 헤딩)에도 옛 요소가 아니라 새 요소를 본다.
    await scrollTo(h['둘째'].id)
    const second = await line(h['둘째'].id)
    await click(second.x + 1, second.y + second.h / 2) // 글자 앞(캐럿 0)
    await sleep(80)
    await key('Backspace')
    check('전제 — 둘째 헤딩이 문단으로 바뀌어 목차에서 빠진다',
      await waitFor(`[...document.querySelectorAll('a.blk-toc-link')].map((a) => a.textContent).join(',') === '첫째,셋째'`, 8000),
      String(await evaluate(`[...document.querySelectorAll('a.blk-toc-link')].map((a) => a.textContent).join(',')`)))
    await key('z', MOD) // 되돌리기 — 같은 블록이 헤딩으로 다시 그려진다
    check('전제 — 다시 헤딩이 되어 목차에 "둘째" 가 돌아온다',
      await waitFor(`[...document.querySelectorAll('a.blk-toc-link')].map((a) => a.textContent).join(',') === '첫째,둘째,셋째'`, 8000),
      String(await evaluate(`[...document.querySelectorAll('a.blk-toc-link')].map((a) => a.textContent).join(',')`)))
    await scrollTo(toc.id)
    await waitFor(`![...document.querySelectorAll('a.blk-toc-link[aria-current="location"]')].some((a) => a.textContent === '둘째')`, 5000)
    await scrollTo(h['둘째'].id)
    check('★ LP-2 — 헤딩의 DOM 이 새로 생긴 뒤에도 "둘째" 까지 굴리면 "둘째" 가 현재 위치',
      await waitFor(`JSON.stringify([...document.querySelectorAll('a.blk-toc-link[aria-current="location"]')].map((a) => a.textContent)) === '["둘째"]'`, 5000),
      await current())

    // LP-2 — 글자는 그대로 두고 블록 색만 바꾼다(블록 메뉴 · 속성만 · 목차 줄은 그대로). 회귀 시험이다 — 색은 안쪽 블록에 달려 `[data-block-id]` 요소는
    // 새로 생기지 않는다(오케스트레이터가 확인 · 상세의 fresh). 그래서 이 단계는 "목차 갱신 없이 헤딩 DOM 만 새로 생긴 경우" 를 가르지 못한다(HANDOFF §3.3-816).
    await scrollTo(h['셋째'].id)
    check('전제 — 색을 바꾸기 전 "셋째" 까지 굴리면 "셋째"(스파이가 요소를 모아 두었다)',
      await waitFor(`JSON.stringify([...document.querySelectorAll('a.blk-toc-link[aria-current="location"]')].map((a) => a.textContent)) === '["셋째"]'`, 5000),
      await current())
    await evaluate(`window.__lp2Old = document.querySelector('[data-block-id="${h['셋째'].id}"]'); null`)
    const third = await line(h['셋째'].id)
    await click(third.x + 1, third.y + third.h / 2)
    await sleep(80)
    await key('/', MOD)
    await waitFor(`!!document.querySelector('[role="menu"][aria-label="블록 메뉴"]')?.contains(document.activeElement)`, 3000)
    await key('ArrowDown')
    await key('ArrowRight')
    await key('End')
    await sleep(40)
    await key('Enter')
    const lp2Look = `(() => { const el = document.querySelector('[data-block-id="${h['셋째'].id}"]'); return JSON.stringify({ fresh: el !== null && el !== window.__lp2Old, color: el?.querySelector(':scope > [data-block-type]')?.getAttribute('data-color') ?? null, toc: [...document.querySelectorAll('a.blk-toc-link')].map((a) => a.textContent).join(',') }) })()`
    check('전제 — "셋째" 의 블록 색만 바뀌었다 · 목차 줄은 그대로',
      await waitFor(`(() => { const v = JSON.parse(${lp2Look}); return v.color === 'red_background' && v.toc === '첫째,둘째,셋째' })()`, 5000),
      String(await evaluate(lp2Look)))
    await scrollTo(toc.id)
    await waitFor(`![...document.querySelectorAll('a.blk-toc-link[aria-current="location"]')].some((a) => a.textContent === '셋째')`, 5000)
    await scrollTo(h['셋째'].id)
    check('★ LP-2 — 색만 바꾼 뒤에도(목차 줄은 그대로) "셋째" 까지 굴리면 "셋째" 가 현재 위치',
      await waitFor(`JSON.stringify([...document.querySelectorAll('a.blk-toc-link[aria-current="location"]')].map((a) => a.textContent)) === '["셋째"]'`, 5000),
      await current())
  } catch (thrown) { await sectionThrew(thrown) } }
}
