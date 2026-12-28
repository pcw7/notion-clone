export default async function run(e2e) {
  const { BASE, check, evaluate, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('디자인 — 설정 · 인박스 (디자인-7c)')) { try {
    // 설정의 왼쪽 목록은 사이드바 줄 모양(30px · 14px · 고른 줄은 따뜻한 회색 5% · 섹션 머리 rgb(161, 158, 153)) · 인박스 필터는 보기 탭 모양
    // (28px · 500 · 고른 것은 바탕 5% · 둥글기 8px) · 인박스 목록은 상자가 아니다(바깥 테두리 없음).
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings` })
    await waitFor(`!!document.querySelector('[data-testid="settings-nav-link"][aria-current="page"]')`, 15000)
    const settings = await evaluate(`(() => {
        const cur = document.querySelector('[data-testid="settings-nav-link"][aria-current="page"]')
        const c = getComputedStyle(cur)
        const head = getComputedStyle(document.querySelector('[data-testid="settings-nav"] h2'))
        return [Math.round(cur.getBoundingClientRect().height), c.fontSize, c.backgroundColor, head.color].join(' ')
      })()`)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
    await waitFor(`!!document.querySelector('[role="group"][aria-label="인박스 필터"] button[aria-pressed="true"]')`, 15000)
    const inbox = await evaluate(`(() => {
        const b = document.querySelector('[role="group"][aria-label="인박스 필터"] button[aria-pressed="true"]')
        const c = getComputedStyle(b)
        const list = document.querySelector('ul[aria-label="알림 목록"]')
        return { filter: [Math.round(b.getBoundingClientRect().height), c.fontWeight, c.backgroundColor, c.borderTopLeftRadius].join(' '), listBorder: list ? getComputedStyle(list).borderTopWidth : 'none' }
      })()`)
    check('★ 설정 목록은 사이드바 줄(30px · 14px · 바탕 5% · 섹션 머리 흐림) · 인박스 필터는 보기 탭(28px · 500 · 바탕 5% · 8px) · 목록은 상자가 아니다',
      settings === '30 14px rgba(33, 27, 23, 0.05) rgb(161, 158, 153)' && inbox.filter === '28 500 rgba(33, 27, 23, 0.05) 8px'
        && (inbox.listBorder === '0px' || inbox.listBorder === 'none'), JSON.stringify({ settings, inbox }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
