import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, block, check, clickSelector, createPage, ctx, evaluate, key, saveBody, sectionIf, sectionThrew, send, waitFor,
    workspaceId,
  } = e2e

  if (sectionIf('버전 되돌리기 — 차이 수 · 감사 (VH-1 · F-11-02)')) { try {
    // 묻는 상자가 "블록 N개가 바뀝니다(더해짐 · 지워짐 · 고쳐짐)"를 말한다 · 되돌리면 감사 로그(API · 화면)에 `page.restored_version` 이 선다 ·
    // 지금과 같은 버전은 "지금과 같습니다" 로 단추가 꺼진다 · 빈 버전은 경고한다. 준비는 서버 명령으로 한다(로그의 시각을 밀어 버전을 만든다).
    // 자기 페이지를 스스로 만든다. 요금제는 끝에 반드시 되돌린다(감사 로그 API 는 Enterprise 만).
    const stamp = Date.now()
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const planBefore = (await dbQuery(`SELECT plan_code FROM workspace WHERE id = $1`, [workspaceId]))[0]?.plan_code ?? 'free'
    const age = (page) => dbQuery(`UPDATE doc_update SET created_at = created_at - interval '3 minutes' WHERE page_id = $1`, [page])
    const DIALOG = '[data-testid="page-history"]'
    const ASK = '[data-testid="version-restore-ask"]'
    const DIFF = '[data-testid="version-restore-diff"]'
    const diffText = () => evaluate(`document.querySelector('${DIFF}')?.textContent ?? null`)
    const openHistory = async (page) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-testid="page-history-open"]')`, 15000)
      // 하이드레이션 전의 첫 클릭은 버려질 수 있다 — 창이 설 때까지 다시 누른다
      for (let tries = 0; tries < 6; tries += 1) {
        await clickSelector('[data-testid="page-history-open"]')
        if (await waitFor(`!!document.querySelector('${DIALOG}')`, 2000)) return true
      }
      return false
    }
    const openAsk = async () => {
      await waitFor(`!!document.querySelector('[data-testid="version-restore"]')`, 8000)
      await clickSelector('[data-testid="version-restore"]')
      return waitFor(`!!document.querySelector('${ASK}')`, 3000)
    }

    try {
      // ① 글을 쓰고 · 버전을 남기고 · 더하고 고친다 — 옛 버전 [가 · 나 · 다], 지금 [가 · 나 고침 · 라]
      const [a, b, c, d] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
      const page = await createPage({ title: `차이수${stamp}`, privateTop: true })
      await saveBody(page, { blocks: [block(a, 'paragraph', '가'), block(b, 'paragraph', '나'), block(c, 'paragraph', '다')] })
      await age(page)
      await saveBody(page, { blocks: [block(a, 'paragraph', '가'), block(b, 'paragraph', '나 고침'), block(d, 'paragraph', '라')] })

      check('전제 — 옛 버전 하나', (await dbQuery(`SELECT count(*)::int AS n FROM page_version WHERE page_id = $1`, [page]))[0].n === 1)
      const opened = await openHistory(page)
      await waitFor(`(document.querySelector('${DIALOG} [data-testid="version-preview"] .blk-editor')?.textContent ?? '').includes('다')`, 8000)
      check('★ 옛 버전을 고르고 되돌리기를 누르면 묻는 상자가 선다 — 바뀌는 수를 말한다(더해짐 1 · 지워짐 1 · 고쳐짐 1)',
        opened && (await openAsk())
          && (await waitFor(`(document.querySelector('${DIFF}')?.textContent ?? '') === '블록 3개가 바뀝니다(더해짐 1 · 지워짐 1 · 고쳐짐 1).'`, 8000)),
        String(await diffText()))
      check('★ 바뀌는 것이 있으면 되돌리기 단추는 켜져 있다', await evaluate(`document.querySelector('[data-testid="version-restore-confirm"]')?.disabled === false`))
      const auditBefore = (await dbQuery(`SELECT count(*)::int AS n FROM audit_event WHERE workspace_id = $1 AND event_type = 'page.restored_version' AND target_id = $2`, [workspaceId, page]))[0].n
      await clickSelector('[data-testid="version-restore-confirm"]')
      check('되돌렸다고 말한다', await waitFor(`(document.querySelector('[data-testid="version-restore-notice"]')?.textContent ?? '').startsWith('되돌렸습니다')`, 8000))

      // ② 감사 — DB 의 한 줄(행위자 · 대상 · 메타) · API · 설정의 감사 로그 화면
      const events = await dbQuery(`SELECT actor_user_id, target_type, metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'page.restored_version' AND target_id = $2`, [workspaceId, page])
      const meta = events[0]?.metadata ?? {}
      check('★ 되돌리면 감사 이벤트 하나 — 행위자 · 대상 페이지 · 메타(바뀐 수 · 대상 버전 · 새 restore 버전)',
        auditBefore === 0 && events.length === 1 && events[0].actor_user_id === ctx.userId && events[0].target_type === 'page'
          && meta.added === 1 && meta.removed === 1 && meta.changed === 1 && meta.many === false
          && typeof meta.versionId === 'string' && typeof meta.restoredVersionId === 'string' && typeof meta.beforeVersionId === 'string',
        JSON.stringify(events))
      await setWorkspacePlan(workspaceId, 'enterprise')
      const api = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/audit?type=page.restored_version&limit=50`, { headers: authed })).json()
      check('★ 감사 로그 API 에 그 이벤트가 있다(종류 거르기)', (api.events ?? []).some((e) => e.type === 'page.restored_version' && e.target?.id === page && e.actor?.userId === ctx.userId),
        JSON.stringify(api).slice(0, 300))
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.audit` })
      const rowText = await waitFor(`[...document.querySelectorAll('[data-testid="audit-panel"] [data-testid="audit-row"]')].some((r) => r.dataset.type === 'page.restored_version')`, 15000)
        ? await evaluate(`[...document.querySelectorAll('[data-testid="audit-panel"] [data-testid="audit-row"][data-type="page.restored_version"]')][0].textContent`)
        : ''
      check('★ 설정의 감사 로그 화면에 "버전 되돌리기"와 바뀐 블록 수가 보인다',
        String(rowText).includes('버전 되돌리기') && String(rowText).includes('바뀐 블록 3개(더해짐 1 · 지워짐 1 · 고쳐짐 1)'), String(rowText))
      await setWorkspacePlan(workspaceId, planBefore)

      // ③ 같은 버전 — 방금 되돌린 버전은 지금과 같다: "지금과 같습니다" · 단추가 꺼진다 · 감사에 더 남지 않는다
      await openHistory(page)
      await waitFor(`document.querySelector('${DIALOG} [data-testid="page-history-item"][aria-current="true"]') !== null`, 8000)
      check('★ 지금과 같은 버전은 "지금과 같습니다 — 되돌려도 바뀌지 않습니다"로 되돌리기 단추가 꺼진다',
        (await openAsk())
          && (await waitFor(`document.querySelector('${DIFF}')?.getAttribute('data-same') === 'true'
              && document.querySelector('[data-testid="version-restore-confirm"]')?.disabled === true`, 8000))
          && (await diffText()) === '지금과 같습니다 — 되돌려도 바뀌지 않습니다.',
        String(await diffText()))
      check('★ 같은 버전은 감사에 더 남지 않는다', (await dbQuery(`SELECT count(*)::int AS n FROM audit_event WHERE workspace_id = $1 AND event_type = 'page.restored_version' AND target_id = $2`, [workspaceId, page]))[0].n === 1)
      await key('Escape')
      await waitFor(`!document.querySelector('${DIALOG}')`, 3000)

      // ④ 빈 버전 — 경고(기존)가 차이 수와 함께 선다: [x] → [] → [y] 로 쓰면 둘째 버전이 빈 본문이다
      const empty = await createPage({ title: `빈버전${stamp}`, privateTop: true })
      await saveBody(empty, { blocks: [block(randomUUID(), 'paragraph', '엑스')] })
      await age(empty)
      await saveBody(empty, { blocks: [] })
      await age(empty)
      await saveBody(empty, { blocks: [block(randomUUID(), 'paragraph', '와이')] })
      await openHistory(empty)
      await waitFor(`document.querySelector('${DIALOG} [data-testid="page-history-item"][aria-current="true"]') !== null`, 8000)
      await waitFor(`document.querySelector('${DIALOG} [data-testid="version-preview"] .blk-editor') !== null || !!document.querySelector('[data-testid="version-restore"]')`, 8000)
      check('★ 빈 버전을 고르면 묻는 상자가 "비어 있습니다 — 지금 본문이 모두 지워집니다"와 바뀌는 수(지워짐 1)를 말한다',
        (await openAsk())
          && (await waitFor(`!!document.querySelector('[data-testid="version-restore-empty"]')`, 5000))
          && (await waitFor(`(document.querySelector('${DIFF}')?.textContent ?? '') === '블록 1개가 바뀝니다(더해짐 0 · 지워짐 1 · 고쳐짐 0).'`, 8000)),
        String(await diffText()))
      await key('Escape')
      await waitFor(`!document.querySelector('${DIALOG}')`, 3000)
    } finally {
      await setWorkspacePlan(workspaceId, planBefore)
    }
    await sleep(300)
  } catch (thrown) { await sectionThrew(thrown) } }
}
