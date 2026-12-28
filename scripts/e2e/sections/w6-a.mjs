export default async function run(e2e) {
  const { authed, BASE, check, clickSelector, evaluate, pageId, sectionIf, sectionThrew, send, waitFor, waitSteady, workspaceId } = e2e

  if (sectionIf('내비게이션 — 최근 · 즐겨찾기 (W6-a)')) { try {
  // 방금까지 여러 페이지를 오갔으므로 사이드바에 "최근"이 있어야 한다.
  await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
  await waitFor(`!!document.querySelector('nav[aria-label="페이지 트리"]')`, 15000)
  // 사이드바(레이아웃)와 본문(페이지)은 같은 요청에서 **병렬로** 렌더된다 — 이 방문의 기록이 이번 사이드바에 실린다는
  // 보장이 없다. 앞 절들이 다른 페이지를 많이 다녀 이 페이지가 최근 목록 밖으로 밀리면 그 경쟁이 드러난다(§7).
  // 한 번 더 열어 방금 기록된 방문을 본다.
  await send('Page.reload')
  await waitFor(`!!document.querySelector('nav[aria-label="페이지 트리"]')`, 15000)
  check('★ 사이드바에 "최근" 섹션이 생긴다 — 방문이 기록됐다',
    await waitFor(`!!document.querySelector('section[aria-label="최근"]')`, 5000),
    await evaluate(`document.querySelector('nav[aria-label="페이지 트리"]')?.textContent?.slice(0, 120) ?? '(사이드바 없음)'`))
  check('지금 보고 있는 페이지가 최근 목록에 있다',
    await evaluate(`!!document.querySelector('section[aria-label="최근"] a[href$="/${pageId}"]')`))

  // 즐겨찾기는 아직 없다 — 빈 섹션은 그리지 않는다.
  check('즐겨찾기가 없으면 그 섹션도 없다', !(await evaluate(`!!document.querySelector('section[aria-label="즐겨찾기"]')`)))

  // 새로 읽은 직후라 서버 HTML 의 별은 아직 손이 없을 수 있다 — 하이드레이션 전에 누르면 클릭이 사라진다. 전체 판(#462 · 페이지와 트리가 큰 때)에서
  // 별이 칠해지지 않은 채 떨어졌다(홀로 · 부하 6배로는 재현하지 못했다). 하이드레이션을 기다려도 남았다 — 진단(아래)이 보인 것은 **클릭이 별을
  // 빗나간 것**이다(요청 없음 · 그 좌표의 요소가 별이 아니라 상단 바 묶음 · #479 의 전체 판). 상단 바는 감기는 칸이라 잰 뒤에 별이 움직인다 —
  // 미리 잰 좌표가 아니라 `clickSelector`(누르기 직전에 그 자리의 요소가 별인지 · 자리가 멈췄는지 본다)로 누른다(도구-8).
  await waitSteady('button[aria-label="즐겨찾기에 넣기"]')
  const starBox = await evaluate(`(() => {
      const b = document.querySelector('button[aria-label="즐겨찾기에 넣기"]')
      if (!b) return null
      b.scrollIntoView({ block: 'center' })
      const r = b.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })()`)
  check('별 버튼이 있다 — 상태를 이름으로도 알린다', !!starBox)
  if (starBox) {
    // 진단 — 전체 판에서만 가끔 별이 칠해지지 않는다(#462 · #472 · 하이드레이션 대기로는 남았다). 클릭이 안 먹었는지(기록이 비었다) · 요청이
    // 거절돼 되돌렸는지(코드가 남는다)를 가른다. 상태는 바꾸지 않는다 — 페이지의 fetch 를 감싸 응답 코드만 적는다.
    await evaluate(`(() => { window.__favLog = []; const f = window.fetch; window.fetch = async (...a) => { const r = await f(...a); if (String(a[0]).includes('/favorite')) window.__favLog.push((a[1]?.method ?? 'GET') + ' ' + r.status); return r }; return true })()`)
    await clickSelector('button[aria-label="즐겨찾기에 넣기"]')
    const starred = await waitFor(`!!document.querySelector('section[aria-label="즐겨찾기"] a[href$="/${pageId}"]')`, 10000)
    const starDiag = starred ? '' : JSON.stringify(await evaluate(`({ log: window.__favLog ?? null, label: document.querySelector('[aria-label^="즐겨찾기에"]')?.getAttribute('aria-label') ?? null,
        top: (() => { const e = document.elementFromPoint(${starBox.x}, ${starBox.y}); return e ? e.tagName + ' ' + (e.getAttribute('aria-label') ?? e.className?.toString().slice(0, 40)) : null })() })`))
    check('★ 별을 누르면 즐겨찾기 섹션이 나타난다', starred, starDiag)
    check('별의 상태가 바뀐다 (aria-pressed)',
      await waitFor(`document.querySelector('button[aria-label="즐겨찾기에서 빼기"]')?.getAttribute('aria-pressed') === 'true'`, 5000))

    // 다시 누르면 사라진다.
    if (await clickSelector('button[aria-label="즐겨찾기에서 빼기"]')) {
      check('다시 누르면 즐겨찾기에서 빠진다',
        await waitFor(`!document.querySelector('section[aria-label="즐겨찾기"]')`, 10000))
    }
  }

  // 제목을 복사해 두지 않는다 — 제목을 바꾸면 최근 목록도 바뀐다.
  const renamed = `이름 바꾼 페이지 ${Date.now()}`
  await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${pageId}`, {
    method: 'PATCH',
    headers: authed,
    body: JSON.stringify({ title: renamed }),
  })
  await send('Page.reload')
  await waitFor(`!!document.querySelector('section[aria-label="최근"]')`, 15000)
  check('★ 제목을 바꾸면 최근 목록의 제목도 바뀐다 — 제목을 복사해 두지 않는다',
    await waitFor(`document.querySelector('section[aria-label="최근"]')?.textContent.includes(${JSON.stringify(renamed)})`, 5000),
    await evaluate(`document.querySelector('section[aria-label="최근"]')?.textContent ?? '(없음)'`))

  } catch (thrown) { await sectionThrew(thrown) } }
}
