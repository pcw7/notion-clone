import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    BASE, block, check, clickSelector, createPage, ctx, evaluate, saveBody, sectionIf, sectionThrew, send, waitFor, workspaceId,
  } = e2e

  if (sectionIf('업데이트 — 하위 페이지 · 블록으로 가기 (UP-1)')) { try {
    // 부모 · 하위 페이지에 긴 본문을 두고(끝 문단이 처음엔 화면 밖), 두 페이지의 끝 문단에 단 코멘트의 활동을 DB 에 넣는다.
    // 하위 포함을 켜면 하위의 항목이 이름과 함께 섞이고, 항목을 누르면 그 블록이 화면에 선다(같은 페이지는 해시로 · 다른 페이지는 그 페이지로).
    // 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const parent = await createPage({ title: `상위${stamp}` })
    const childTitle = `하위${stamp}`
    const child = await createPage({ title: childTitle, parentPageId: parent })
    const lastOfParent = randomUUID()
    const lastOfChild = randomUUID()
    const longBody = (last, tag) => ({
      blocks: [
        ...Array.from({ length: 45 }, (_, i) => block(randomUUID(), 'paragraph', `${tag} 문단 ${i + 1}`)),
        block(last, 'paragraph', `${tag} 끝 문단`),
      ],
    })
    // 상위의 본문은 하위 페이지 참조를 빼지 않는다(빠진 참조는 저장이 거부한다)
    const parentDoc = longBody(lastOfParent, '상위')
    parentDoc.blocks.unshift({ id: child, type: 'page', title: [], properties: {}, format: {}, children: [] })
    await saveBody(parent, parentDoc)
    await saveBody(child, longBody(lastOfChild, '하위'))
    for (const [pageRow, blockRow] of [[parent, lastOfParent], [child, lastOfChild]]) {
      await dbQuery(
        `INSERT INTO activity_event (id, workspace_id, page_id, block_id, actor_id, type) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'comment.created')`,
        [workspaceId, pageRow, blockRow, ctx.userId],
      )
    }

    const DIALOG = '[data-testid="page-updates"]'
    const ITEMS = `${DIALOG} [data-testid="page-update-item"]`
    const openUpdates = async () => {
      for (let tries = 0; tries < 6; tries += 1) {
        await clickSelector('[data-testid="page-updates-open"]')
        if (await waitFor(`!!document.querySelector('${DIALOG}')`, 2000)) return true
      }
      return false
    }
    const landed = (id) => `(() => { const c = document.querySelector('[data-block-id="${id}"]'); if (!c) return false
        const top = c.getBoundingClientRect().top; return top >= 0 && top < window.innerHeight - 20 && window.location.hash === '#${id}' })()`
    const openParent = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${parent}` })
      await waitFor(`!!document.querySelector('[data-testid="page-updates-open"]') && !!document.querySelector('[data-block-id="${lastOfParent}"]')`, 20000)
    }

    await openParent()
    check('전제 — 끝 문단은 처음에 화면 밖이다', await evaluate(`document.querySelector('[data-block-id="${lastOfParent}"]').getBoundingClientRect().top > window.innerHeight`))
    check('★ 패널이 열린다 — "하위 페이지 포함"은 꺼져 있다', (await openUpdates()) && (await waitFor(`document.querySelector('[data-testid="updates-include-subpages"]')?.checked === false`, 5000)))
    check('★ 꺼져 있으면 하위의 항목이 없다 — 그 페이지 항목 둘(만들기 · 코멘트)',
      await waitFor(`document.querySelectorAll('${ITEMS}').length === 2 && !document.querySelector('[data-testid="updates-item-page"]')`, 8000))
    await clickSelector('[data-testid="updates-include-subpages"]')
    check('★ 켜면 하위의 항목이 그 이름과 함께 섞인다',
      await waitFor(`(() => { const names = [...document.querySelectorAll('${ITEMS} [data-testid="updates-item-page"]')].map((e) => e.textContent)
          return names.length >= 2 && names.every((n) => n === '${childTitle}') && document.querySelectorAll('${ITEMS}').length >= 4 })()`, 8000))

    // 하위 페이지의 코멘트 항목을 누른다 → 그 페이지의 그 블록
    await evaluate(`(() => { const li = [...document.querySelectorAll('${ITEMS}')].find((l) => l.dataset.type === 'comment.created' && l.querySelector('[data-testid="updates-item-page"]'))
        li?.querySelector('[data-testid="updates-item-jump"]')?.setAttribute('data-e2e-pick', '1') })()`)
    await clickSelector('[data-e2e-pick="1"]')
    check('★ 하위 페이지의 코멘트 항목을 누르면 그 페이지의 그 블록이 화면에 선다',
      await waitFor(`location.pathname.endsWith('/${child}') && ${landed(lastOfChild)}`, 20000),
      await evaluate(`JSON.stringify({ path: location.pathname.slice(-8), hash: location.hash.slice(0, 10) })`))

    // 같은 페이지의 블록 항목 — 해시로(페이지를 다시 열지 않는다)
    await openParent()
    await openUpdates()
    await waitFor(`!!document.querySelector('${ITEMS} [data-testid="updates-item-jump"]')`, 8000)
    check('★ 블록이 없는 항목(만들기)은 눌러지지 않는다 — 이 페이지의 항목 중 누를 수 있는 것은 코멘트 하나',
      (await evaluate(`document.querySelectorAll('${ITEMS} [data-testid="updates-item-jump"]').length`)) === 1)
    await clickSelector('[data-testid="updates-item-jump"]')
    check('★ 이 페이지의 블록 항목을 누르면 그 블록이 화면에 서고 패널이 닫힌다',
      await waitFor(`location.pathname.endsWith('/${parent}') && ${landed(lastOfParent)} && !document.querySelector('${DIALOG}')`, 15000),
      await evaluate(`JSON.stringify({ path: location.pathname.slice(-8), hash: location.hash.slice(0, 10) })`))

    // UP-2 — 편집 항목(`block.updated`)도 바뀐 블록(열 `block_id`)이 있으면 그 블록으로 간다
    const editedBlock = parentDoc.blocks[30].id
    await dbQuery(
      `INSERT INTO activity_event (id, workspace_id, page_id, block_id, actor_id, type, payload) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'block.updated', $5::jsonb)`,
      [workspaceId, parent, editedBlock, ctx.userId, JSON.stringify({ block_id: editedBlock })],
    )
    await openParent()
    await openUpdates()
    await waitFor(`!!document.querySelector('${ITEMS}[data-type="block.updated"] [data-testid="updates-item-jump"]')`, 8000)
    check('★ 편집 항목을 누르면 그 블록이 화면에 서고 패널이 닫힌다 (UP-2)', await (async () => {
      await clickSelector(`${ITEMS}[data-type="block.updated"] [data-testid="updates-item-jump"]`)
      return waitFor(`location.pathname.endsWith('/${parent}') && ${landed(editedBlock)} && !document.querySelector('${DIALOG}')`, 15000)
    })(), await evaluate(`JSON.stringify({ path: location.pathname.slice(-8), hash: location.hash.slice(0, 10) })`))

    // 패널을 다시 열면 토글은 꺼져 있다
    check('★ 패널을 다시 열면 "하위 페이지 포함"은 꺼져 있다',
      (await openUpdates()) && (await waitFor(`document.querySelector('[data-testid="updates-include-subpages"]')?.checked === false`, 5000)))

    // UP-3 — 패널을 연 채 활동이 남으면 새로고침 없이 항목이 선다(다른 쪽에서 남긴 코멘트 활동 — DB 트리거가 신호를 보낸다)
    const countItems = () => evaluate(`document.querySelectorAll('${ITEMS}').length`)
    const before = await countItems()
    await dbQuery(
      `INSERT INTO activity_event (id, workspace_id, page_id, block_id, actor_id, type) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'comment.created')`,
      [workspaceId, parent, lastOfParent, ctx.userId],
    )
    check('★ 패널을 연 채 활동이 남으면 새로고침 없이 항목이 선다 (UP-3)', await waitFor(`document.querySelectorAll('${ITEMS}').length === ${before + 1}`, 10000), String(before))
    // 하위 포함을 켜면 하위 페이지의 활동도 받는다
    await clickSelector('[data-testid="updates-include-subpages"]')
    await waitFor(`!!document.querySelector('${ITEMS} [data-testid="updates-item-page"]')`, 8000)
    const withChild = await countItems()
    await dbQuery(
      `INSERT INTO activity_event (id, workspace_id, page_id, block_id, actor_id, type) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'comment.created')`,
      [workspaceId, child, lastOfChild, ctx.userId],
    )
    check('★ 하위 포함을 켜면 하위 페이지의 새 활동도 새로고침 없이 선다 (UP-3)', await waitFor(`document.querySelectorAll('${ITEMS}').length === ${withChild + 1}`, 10000), String(withChild))
  } catch (thrown) { await sectionThrew(thrown) } }
}
