import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, block, check, clickSelector, evaluate, key, pagesUrl, saveBody, sectionIf, sectionThrew, send, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('버전 미리보기의 바뀐 곳 (VH-2 · F-11-01)')) { try {
    // 고른 버전을 바로 앞 버전과 견준다 — 더해진 · 고쳐진 블록의 컨테이너에 `data-version-change` · 머리의 범례 수 · "바뀐 곳 표시" 를 끄면 사라진다 ·
    // 가장 오래된 버전은 견줄 앞 버전이 없다. 자기 페이지를 스스로 만들고 끝에 치운다(`age` = 로그의 시각을 밀어 버전을 만든다).
    const stamp = Date.now()
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const age = (page) => dbQuery(`UPDATE doc_update SET created_at = created_at - interval '3 minutes' WHERE page_id = $1`, [page])
    const DIALOG = '[data-testid="page-history"]'
    const SUMMARY = '[data-testid="version-changes-summary"]'
    const TOGGLE = '[data-testid="version-changes-toggle"]'
    const PREVIEW = `${DIALOG} [data-testid="version-preview"]`
    const markOf = (id) => evaluate(`document.querySelector('${PREVIEW} [data-block-id="${id}"]')?.getAttribute('data-version-change') ?? null`)
    const markCount = () => evaluate(`document.querySelectorAll('${PREVIEW} [data-version-change]').length`)
    const summaryText = () => evaluate(`document.querySelector('${SUMMARY}')?.textContent ?? null`)
    const page = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `바뀐곳${stamp}`, privateTop: true }) })).json()).page.id
    try {
      // 버전 둘 — 첫째 [가 · 나 · 다] · 둘째 [가 · 나 고침 · 라](둘째는 첫째에 견주면 더해짐 1(라) · 고쳐짐 1(나) · 지워짐 1(다))
      const [a, b, c, d] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
      await saveBody(page, { blocks: [block(a, 'paragraph', '가'), block(b, 'paragraph', '나'), block(c, 'paragraph', '다')] })
      await age(page)
      await saveBody(page, { blocks: [block(a, 'paragraph', '가'), block(b, 'paragraph', '나 고침'), block(d, 'paragraph', '라')] })
      await age(page)
      await saveBody(page, { blocks: [block(a, 'paragraph', '가'), block(b, 'paragraph', '나 고침'), block(d, 'paragraph', '라'), block(randomUUID(), 'paragraph', '마')] })
      const versions = await dbQuery(`SELECT id FROM page_version WHERE page_id = $1 ORDER BY through_seq`, [page])
      check('전제 — 버전 둘', versions.length === 2, String(versions.length))

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-testid="page-history-open"]')`, 15000)
      let opened = false
      for (let tries = 0; tries < 6 && !opened; tries += 1) {
        await waitHydrated('[data-testid="page-history-open"]', 15000)
        await clickSelector('[data-testid="page-history-open"]')
        opened = await waitFor(`!!document.querySelector('${DIALOG}')`, 2000)
      }
      check('전제 — 기록 창이 선다', opened)
      // 가장 최근 버전(둘째)이 처음 골라진다
      await waitFor(`document.querySelector('${PREVIEW} [data-block-id="${d}"]') !== null`, 10000)
      await waitFor(`(document.querySelector('${SUMMARY}')?.textContent ?? '').startsWith('앞 버전보다')`, 10000)

      check('★ 범례가 앞 버전과의 차이 수를 말한다 — 더한 블록 1 · 고친 블록 1 · 지운 블록 1',
        (await summaryText()) === '앞 버전보다 더한 블록 1 · 고친 블록 1 · 지운 블록 1', String(await summaryText()))
      check('★ 더해진 블록의 컨테이너에 data-version-change="added"', (await markOf(d)) === 'added', String(await markOf(d)))
      check('★ 고쳐진 블록의 컨테이너에 data-version-change="changed"', (await markOf(b)) === 'changed', String(await markOf(b)))
      check('★ 바뀌지 않은 블록에는 표시가 없다 · 표시는 둘뿐이다', (await markOf(a)) === null && (await markCount()) === 2, `${await markOf(a)} · ${await markCount()}`)

      // 표시를 끄면 사라지고 켜면 돌아온다
      await waitHydrated(TOGGLE, 15000)
      check('"바뀐 곳 표시" 는 기본으로 켜져 있다', await evaluate(`document.querySelector('${TOGGLE}')?.checked === true`))
      await clickSelector(TOGGLE)
      check('★ 체크박스를 끄면 표시가 사라진다 — 범례는 그대로',
        (await waitFor(`document.querySelectorAll('${PREVIEW} [data-version-change]').length === 0`, 5000))
          && (await summaryText()) === '앞 버전보다 더한 블록 1 · 고친 블록 1 · 지운 블록 1')
      await clickSelector(TOGGLE)
      check('다시 켜면 표시가 돌아온다', await waitFor(`document.querySelectorAll('${PREVIEW} [data-version-change]').length === 2`, 5000))

      // 가장 오래된 버전 — 견줄 앞 버전이 없다
      await clickSelector(`${DIALOG} [data-testid="page-history-item"][data-version-id="${versions[0].id}"]`)
      check('★ 가장 오래된 버전은 "견줄 앞 버전이 없습니다" — 표시가 없다',
        (await waitFor(`(document.querySelector('${SUMMARY}')?.textContent ?? '').includes('견줄 앞 버전이 없습니다')`, 8000))
          && (await waitFor(`document.querySelector('${PREVIEW} [data-block-id="${c}"]') !== null`, 8000))
          && (await markCount()) === 0,
        `${await summaryText()} · ${await markCount()}`)
      await key('Escape')
      await waitFor(`!document.querySelector('${DIALOG}')`, 3000)
    } finally {
      await fetch(`${pagesUrl}/${page}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
    await sleep(300)
  } catch (thrown) { await sectionThrew(thrown) } }
}
