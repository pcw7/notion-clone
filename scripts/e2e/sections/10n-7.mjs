import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { BASE, check, move, prefetchCount, rect, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('링크 미리받기 — 뜻을 보일 때만 (10n-7 · F-12-18)')) { try {
    // 보이는 링크마다 미리받지 않는다(`src/app/link.tsx` · HANDOFF §3.2-271) — 사이드바의 링크가 화면에 있어도 요청이 없고, 올려 두면 그
    // 링크를 미리받는다. 전에는 화면이 다시 그려질 때마다 링크마다 나가(갤러리 절 한 판 77번) 떠날 때 끊겨 서버가 오류를 찍었다.
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
    await waitFor(`!!document.querySelector('[data-testid="sidebar-library"]')`, 15000)
    const before = prefetchCount()
    // 없음을 보는 검사라 시간을 준다 — 보이는 링크의 미리받기는 화면이 서고 한가할 때 나간다(전에는 1초 안에 나갔다)
    await sleep(2500)
    const idle = prefetchCount() - before
    check('★ 화면에 보이는 링크는 미리받지 않는다 — 사이드바 · 목록의 링크가 있어도 미리받기 요청이 없다', idle === 0, `${idle}번`)
    const lib = await rect('[data-testid="sidebar-library"]')
    await move(lib.x + lib.w / 2, lib.y + lib.h / 2)
    let hovered = false
    for (const end = Date.now() + 5000; Date.now() < end && !hovered; await sleep(100)) hovered = prefetchCount() > before + idle
    check('올려 두면 그 링크를 미리받는다(뜻을 보인 링크만)', hovered, `${prefetchCount() - before - idle}번`)
    await move(5, 5)
  } catch (thrown) { await sectionThrew(thrown) } }
}
