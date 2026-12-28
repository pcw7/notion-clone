export default async function run(e2e) {
  const { authed, BASE, check, clickText, panelText, REACT_LIVE, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('공유 패널 (F-06-05)')) { try {
  // 새 페이지 + 하위 페이지에서 본다 — 상속 표시와 "따로 관리하기"가 핵심이다.
  const shareParent = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: '{}' })).json()).page.id
  const shareChild = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ parentPageId: shareParent }) })).json()).page.id



  // ① 루트 페이지 — 모두에게 전체 권한이 직접 부여돼 있다.
  // 단추가 서는 것만이 아니라 React 가 붙기까지 기다린다 — 서버가 그린 단추를 그 전에 누르면 패널이 열리지 않는다(UI-1 묶음 판 · 감속 4 에서 "(패널 없음)")
  const shareHydrated = `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유' && ${REACT_LIVE}(b))`
  await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${shareParent}` })
  await waitFor(shareHydrated, 15000)
  check('공유 버튼이 있다', await clickText('공유'))
  check('★ 루트 페이지는 "모든 멤버"에게 부여돼 있다',
    await waitFor(`(document.querySelector('[role="dialog"][aria-label="공유 설정"]')?.textContent ?? '').includes('워크스페이스 모든 멤버')`, 5000),
    await panelText())
  check('루트에서는 상속 표시가 없다', !(await panelText()).includes('상위에서 상속됨'))

  // ② 하위 페이지 — 같은 주체가 "상속됨"으로 보인다.
  await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${shareChild}` })
  await waitFor(shareHydrated, 15000)
  await clickText('공유')
  check('★ 하위 페이지에서는 "상위에서 상속됨"으로 표시된다',
    await waitFor(`(document.querySelector('[role="dialog"][aria-label="공유 설정"]')?.textContent ?? '').includes('상위에서 상속됨')`, 5000),
    await panelText())
  check('상위 설정을 따르고 있다고 말해 준다', (await panelText()).includes('상위 페이지의 공유 설정을 따르고'))

  // ③ ★ "따로 관리하기" — 끊는 순간 상속분이 복사돼야 한다(불변식 P1).
  check('"따로 관리하기"를 누른다', await clickText('따로 관리하기'))
  // 끊은 뒤의 모습을 기다린다 — '따로 관리' 만 보면 누르기 전부터 있는 버튼("따로 관리하기")에 맞아 기다리지 않는다(부하에서 다시
  // 그리기 전에 읽었다 · Phase 2 1a 의 전체 판).
  await waitFor(`(() => {
      const text = document.querySelector('[role="dialog"][aria-label="공유 설정"]')?.textContent ?? ''
      return text.includes('따로 관리되고 있습니다') && !text.includes('상위에서 상속됨')
    })()`, 10000)
  const afterRestrict = await panelText()
  check('★ 끊어도 접근이 사라지지 않는다 — 상속분이 이 페이지로 복사됐다 (P1)',
    afterRestrict.includes('워크스페이스 모든 멤버') && !afterRestrict.includes('상위에서 상속됨'),
    afterRestrict)
  check('끊었다는 것을 말로 알려준다', afterRestrict.includes('따로 관리되고 있습니다'))
  check('서버에도 반영됐다 — 이제 이 노드가 직접 갖고 있다', await (async () => {
    const data = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${shareChild}/access`, { headers: authed })).json()
    return data.entries.some((e) => e.principalType === 'workspace_everyone' && !e.inherited)
  })())

  // ④ 마지막 관리자를 지우려 하면 막고 이유를 말한다.
  check('"제거"를 누른다', await clickText('제거'))
  check('★ 관리할 사람이 아무도 안 남는 제거는 막는다',
    await waitFor(`[...document.querySelectorAll('[role="alert"]')].some((e) => e.textContent.includes('관리할 수 있는 사람'))`, 5000),
    await panelText())
  check('막힌 뒤에도 권한은 그대로다', (await panelText()).includes('워크스페이스 모든 멤버'))

  } catch (thrown) { await sectionThrew(thrown) } }
}
