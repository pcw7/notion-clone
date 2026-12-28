import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickOn, createUser, evaluate, joinAs, mentionTarget, pageMentionRun, readBody, saveBody, sectionIf, sectionThrew,
    send, textRun, waitFor, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('페이지 복제 (복제 6a · 6b · F-02-09 · F-08-01)')) { try {
  // 재매핑 · 권한 · 상한의 규칙은 `duplicate-remap.test.ts` · `duplicate.db.test.ts` 가 본다. 여기서는 빌드된 앱에서
  // 라우트가 실제로 답하는지, 그리고 **사본이 열리는 진짜 페이지인지**를 본다.
    const newPage = async (title, parent) => {
      const res = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, {
        method: 'POST',
        headers: authed,
        body: JSON.stringify({ title, ...(parent ? { parentPageId: parent } : {}) }),
      })
      return (await res.json()).page.id
    }
    const duplicate = async (pageId, body = {}) => {
      const res = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${pageId}/duplicate`, {
        method: 'POST',
        headers: authed,
        body: JSON.stringify(body),
      })
      return { status: res.status, body: await res.json().catch(() => null) }
    }
    const stamp = Date.now()
    const outside = await newPage(`바깥 문서 ${stamp}`)
    const source = await newPage(`복제 원본 ${stamp}`)
    const child = await newPage('하위 문서', source)
    const marker = `사본에서도 보이는 글 ${stamp}`
    await saveBody(source, {
      blocks: [
        { id: randomUUID(), type: 'paragraph', title: [textRun(marker)], properties: {}, format: {}, children: [] },
        { id: randomUUID(), type: 'paragraph', title: [pageMentionRun(child), pageMentionRun(outside)], properties: {}, format: {}, children: [] },
        { id: child, type: 'page', title: [], properties: {}, format: {}, children: [] },
      ],
    })

    const made = await duplicate(source)
    check('★ 복제하면 사본이 생긴다 — 제목에 꼬리표가 붙고 하위 페이지까지 따라온다',
      made.status === 201 && made.body?.page?.plainTitle === `복제 원본 ${stamp} (1)` && made.body?.pages === 2
        && made.body?.skipped === 0,
      `${made.status} ${JSON.stringify(made.body?.page?.plainTitle)} pages=${made.body?.pages}`)

    const copyId = made.body.page.id
    const copied = await readBody(copyId)
    const runs = copied.doc.blocks[1].title
    const copiedChild = copied.doc.blocks[2]
    check('★ 안쪽 멘션은 **사본의** 하위 페이지를, 바깥 멘션은 원본을 가리킨다 — 이 조각이 고정한 규칙',
      mentionTarget(runs[0])?.id === copiedChild.id && mentionTarget(runs[0])?.id !== child
        && mentionTarget(runs[1])?.id === outside,
      `${mentionTarget(runs[0])?.id} · ${mentionTarget(runs[1])?.id}`)
    check('원본의 본문은 그대로다 — 복제가 원본을 고치지 않는다',
      mentionTarget((await readBody(source)).doc.blocks[1].title[0])?.id === child)

    const cycle = await duplicate(source, { parentPageId: source })
    check('자기 자신 안으로는 복제할 수 없다', cycle.status === 400 && cycle.body?.error === 'cycle',
      `${cycle.status} ${JSON.stringify(cycle.body)}`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${copyId}` })
    check('★ 사본은 열리는 진짜 페이지다 — 본문과 하위 페이지가 화면에 선다',
      (await waitFor(`(document.body?.textContent ?? '').includes(${JSON.stringify(marker)})`, 15000))
        && (await evaluate(`document.querySelectorAll('.blk-editor .blk-page-link').length === 1
            && [...document.querySelectorAll('.blk-editor .blk-page-link')].every((e) => e.textContent === '하위 문서')`)),
      await evaluate(`[...document.querySelectorAll('.blk-editor .blk-page-link')].map((e) => e.textContent).join() || '(참조 없음)'`))
    check('사이드바에도 사본이 선다',
      await waitFor(`!!document.querySelector('nav[aria-label="페이지 트리"] a[href$="/${copyId}"]')`, 8000))

    // ── 화면 (6b) ──
    // 사본이 트리에 섰는가는 **옮겨 간 주소의 페이지가 트리에 링크로 섰는가**로 본다. 링크 개수로 세면 안 된다 — 원본 화면에서는 원본의
    // 하위 페이지가 펼쳐져 세어지고, 사본으로 옮겨 가면 그 가지가 접혀 하나가 빠진다(+1 −1 로 개수가 그대로 — #323 의 전체 판에서 찾았다).
    const treeLinks = () => evaluate(`[...document.querySelectorAll('nav[aria-label="페이지 트리"] a')].map((a) => a.textContent.trim().slice(0, 24)).join(' | ')`)
    const landedCopy = (from) => `(() => {
        const id = location.pathname.split('/').pop()
        return /^[0-9a-f-]{36}$/.test(id) && id !== ${JSON.stringify(source)} && location.pathname !== ${JSON.stringify(from)}
          && (document.body?.textContent ?? '').includes(${JSON.stringify(marker)})
          && !!document.querySelector('nav[aria-label="페이지 트리"] a[href$="/' + id + '"]')
      })()`
    // 실패하면 세 조건을 따로 — 주소 · 본문의 글 · 트리의 링크(그 페이지의 href 들)
    const landedWhy = () => evaluate(`(() => {
        const id = location.pathname.split('/').pop()
        const hrefs = [...document.querySelectorAll('nav[aria-label="페이지 트리"] a')].map((a) => a.getAttribute('href')).filter((h) => h?.includes(id))
        return JSON.stringify({ id, marker: (document.body?.textContent ?? '').includes(${JSON.stringify(marker)}), hrefs })
      })()`)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${source}` })
    await waitFor(`!!document.querySelector('[data-testid="page-duplicate"]')`, 15000)
    await clickOn('[data-testid="page-duplicate"]')
    check('★ 페이지의 "복제"를 누르면 사본으로 옮겨 간다 — 본문이 따라와 있고 트리에 사본이 선다',
      await waitFor(landedCopy(`/w/${workspaceId}/${source}`), 15000),
      `${await landedWhy()} · ${await treeLinks()}`)

    // 사이드바 줄의 ··· 메뉴 → 복제 — 원본 옆에 하나 더(SM-1 · 전에는 줄의 ⧉ 단추였다).
    const sourceMenu = `[data-menu-row="${source}"] [data-testid="sidebar-item-menu-open"]`
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
    await waitFor(`!!document.querySelector('nav[aria-label="페이지 트리"] a[href$="/${source}"]')`, 15000)
    // 서버가 그린 ··· 를 곧바로 누르지 않는다 — 하이드레이션 뒤 사이드바의 펼침(localStorage)이 돌아와 줄이 움직인다(#388 의 영향 판에서
    // 아래 데이터베이스 줄의 단추를 눌렀다 · HANDOFF §3.3-483)
    await waitSteady(sourceMenu)
    await clickOn(sourceMenu)
    await waitFor(`!!document.querySelector('[data-testid="sidebar-menu-duplicate"]')`, 10000)
    await clickOn('[data-testid="sidebar-menu-duplicate"]')
    check('★ 사이드바 줄의 ··· 메뉴 → 복제로도 복제한다 — 사본으로 옮겨 가고 트리에 사본이 선다',
      await waitFor(landedCopy(`/w/${workspaceId}`), 15000),
      `${await landedWhy()} · ${await treeLinks()}`)

    // ── 빠진 것이 있으면 멈춰서 말한다 ──
    // 볼 수 없는 하위 페이지를 만든다(`볼 수 없는 하위 페이지의 참조` 절과 같은 방법). 따로 만든 페이지에서 한다 —
    // 소유자도 못 보는 페이지를 앞 절의 트리에 남기지 않는다.
    const partial = await newPage(`일부만 복제 ${stamp}`)
    const hidden = await newPage('숨길 하위', partial)
    const access = (body) =>
      fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${hidden}/access`, { method: 'POST', headers: authed, body: JSON.stringify(body) })
    await access({ action: 'restrict' })
    // 이 세션이 아닌 **이 워크스페이스의 사람** 하나에게만 남긴다 — 워크스페이스 밖의 id 에는 이제 줄 수 없다(7d-2).
    const keeper = await joinAs(workspaceId, await createUser('숨긴 하위의 관리자'), 'member')
    await access({ action: 'grant', principal: { type: 'user', id: keeper.userId }, level: 'full_access' })
    await access({ action: 'revoke', principal: { type: 'workspace_everyone' } })

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${partial}` })
    await waitFor(`!!document.querySelector('[data-testid="page-duplicate"]')`, 15000)
    await clickOn('[data-testid="page-duplicate"]')
    check('★ 볼 수 없는 하위 페이지가 빠지면 **멈춰서 말한다** — 옮겨 가면 그 말이 사라진다',
      (await waitFor(`!!document.querySelector('[data-testid="page-duplicate-note"]')`, 15000))
        && (await evaluate(`document.querySelector('[data-testid="page-duplicate-note"]').textContent.includes('1개')`))
        && (await evaluate(`location.pathname.endsWith('/${partial}')`)),
      await evaluate(`document.querySelector('[data-testid="page-duplicate-note"]')?.textContent ?? '(말이 없다)'`))
    await clickOn('[data-testid="page-duplicate-open"]')
    check('"사본 열기"로 그때 옮겨 간다',
      await waitFor(`!location.pathname.endsWith('/${partial}') && !!document.querySelector('[data-testid="page-duplicate"]')`, 15000))
  } catch (thrown) { await sectionThrew(thrown) } }
}
