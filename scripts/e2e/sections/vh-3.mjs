import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, block, check, clickSelector, createUser, ctx, evaluate, joinAs, json, key, pagesUrl, readBody, saveBody, sectionIf,
    sectionThrew, send, src, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('템플릿 편집 화면의 버전 기록 (VH-3 · F-11-01)')) { try {
    // 템플릿 편집 화면의 머리에도 "기록" 단추가 선다(페이지 화면과 같은 단추 · 같은 판정) — 앞 버전을 미리보고 되돌리면 열린 템플릿 본문이 그 버전이 된다
    // (서버로도 확인). 읽기 권한만 있는 사람에게는 단추가 없다. 자기 데이터를 스스로 만들고 끝에 치운다(`age` = 로그의 시각을 밀어 버전을 만든다).
    const stamp = Date.now()
    const { query: dbQuery } = await import(src('db/pool.ts'))
    const dbMod = await import(src('database/database.ts'))
    const tplMod = await import(src('database/template.ts'))
    const aclMod = await import(src('permissions/acl.ts'))
    const age = (page) => dbQuery(`UPDATE doc_update SET created_at = created_at - interval '3 minutes' WHERE page_id = $1`, [page])
    const DIALOG = '[data-testid="page-history"]'
    const PREVIEW = `${DIALOG} [data-testid="version-preview"] .blk-editor`
    const LIVE = 'section[aria-label="본문"] .blk-editor'
    const liveText = () => evaluate(`document.querySelector('${LIVE}')?.textContent ?? null`)
    const created = await dbMod.createDatabase(ctx, { name: `틀기록${stamp}` })
    if (!created.ok) throw new Error(`표 준비 실패: ${created.reason}`)
    const made = await tplMod.createTemplate(ctx, created.value.dataSourceId, { title: `틀${stamp}` })
    if (!made.ok) throw new Error(`템플릿 준비 실패: ${made.reason}`)
    const templateId = made.value.id
    const url = `${BASE}/w/${workspaceId}/db/${created.value.id}/templates/${templateId}`
    try {
      await saveBody(templateId, { blocks: [block(randomUUID(), 'paragraph', '옛 안건')] })
      await age(templateId)
      await saveBody(templateId, { blocks: [block(randomUUID(), 'paragraph', '새 안건')] })
      const versions = (await dbQuery(`SELECT count(*)::int AS n FROM page_version WHERE page_id = $1`, [templateId]))[0].n
      check('전제 — 템플릿 본문에 버전이 쌓였다(옛 안건)', versions === 1, String(versions))

      await send('Page.navigate', { url })
      await waitFor(`!!document.querySelector('[data-testid="page-history-open"]')`, 15000)
      await waitFor(`(document.querySelector('${LIVE}')?.textContent ?? '').includes('새 안건')`, 15000)
      let opened = false
      for (let tries = 0; tries < 6 && !opened; tries += 1) {
        await waitHydrated('[data-testid="page-history-open"]', 15000)
        await clickSelector('[data-testid="page-history-open"]')
        opened = await waitFor(`!!document.querySelector('${DIALOG}')`, 2000)
      }
      check('★ 템플릿 편집 화면의 "기록" 을 누르면 기록 창이 열린다', opened)
      check('★ 앞 버전을 미리본다 — 그 시점의 템플릿 본문(옛 안건 · 새 안건은 없다)',
        await waitFor(`(document.querySelector('${PREVIEW}')?.textContent ?? '') === '옛 안건'`, 10000),
        String(await evaluate(`document.querySelector('${PREVIEW}')?.textContent ?? null`)))
      await waitHydrated('[data-testid="version-restore"]', 15000)
      await clickSelector('[data-testid="version-restore"]')
      await waitFor(`!!document.querySelector('[data-testid="version-restore-confirm"]')`, 5000)
      await waitHydrated('[data-testid="version-restore-confirm"]', 15000)
      await waitFor(`document.querySelector('[data-testid="version-restore-confirm"]')?.disabled === false`, 8000)
      await clickSelector('[data-testid="version-restore-confirm"]')
      check('★ 되돌리면 열린 템플릿 본문이 그 버전이 된다(화면)',
        await waitFor(`(() => { const t = document.querySelector('${LIVE}')?.textContent ?? ''
            return t.startsWith('옛 안건') && !t.includes('새 안건') })()`, 15000),
        String(await liveText()))
      const body = JSON.stringify((await readBody(templateId)).doc.blocks.map((b) => b.title))
      check('★ 서버의 템플릿 본문도 그 버전이다', body.includes('옛 안건') && !body.includes('새 안건'), body)
      await key('Escape')
      await waitFor(`!document.querySelector('${DIALOG}')`, 3000)

      // 볼 수만 있는 사람 — 단추가 없다(서버도 403 — 판정이 페이지와 같다)
      const viewer = await joinAs(workspaceId, await createUser(`틀 기록 보기만 ${stamp}`), 'member')
      const full = await aclMod.grantAccess(ctx, created.value.id, { type: 'user', id: ctx.userId }, 'full_access')
      const cut = await aclMod.revokeAccess(ctx, created.value.id, { type: 'workspace_everyone', id: null })
      const shared = await aclMod.grantAccess(ctx, created.value.id, { type: 'user', id: viewer.userId }, 'view')
      const viewerHtml = await (await fetch(url, { headers: { ...json, cookie: `nc_session=${viewer.token}` } })).text()
      check('★ 볼 수만 있는 사람에게는 템플릿 화면에 "기록" 단추가 없다',
        full.ok && cut.ok && shared.ok && viewerHtml.includes('template-banner') && !viewerHtml.includes('data-testid="page-history-open"'),
        JSON.stringify([full.ok, cut.ok, shared.ok, viewerHtml.length]))
    } finally {
      await fetch(`${pagesUrl}/${created.value.id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
    await sleep(300)
  } catch (thrown) { await sectionThrew(thrown) } }
}
