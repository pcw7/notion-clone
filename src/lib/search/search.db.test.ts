/**
 * 검색 질의 — W7 (F-07-01 · F-07-07)
 *
 * 이 파일이 지키는 것.
 *
 *   ① **권한.** 볼 수 없는 페이지는 결과에도, 건수에도, 제목 미리보기에도
 *      나타나지 않는다. F-07-07 은 이것을 "기능 결함이 아니라 보안 사고"라고 했다
 *   ② **한국어가 조사를 넘어 검색된다.** `'검색'` 으로 `'검색이'` 를 찾는다 —
 *      tsvector 단일 축이면 여기서 죽는다
 *   ③ **페이지네이션이 권한 때문에 깨지지 않는다.** 필터가 쿼리 안에 있으므로
 *      "25건 요청 → 3건 반환"이 일어나지 않는다
 *   ④ **짧은 쿼리와 0건을 구분한다.** 화면이 다르다
 *   ⑤ 휴지통 · 제목 우선 정렬 · breadcrumb
 *   ⑥ ★ 필터(10a-1 · F-07-03) — 제목만(본문에만 있는 말은 빠진다) · 내가 만든 · 최근 편집 기간 · 이 페이지 아래(그 페이지 자신은 빼고) ·
 *      검색어 없이 필터로만 · 짧은 검색어는 여전히 짧다 · 필터도 권한 스코프 안이다(볼 수 없는 페이지 아래를 골라도 그 페이지는 없다)
 *   ⑦ ★ 사람 · 팀스페이스(10a-3a · F-07-03) — 만든 사람 · 최종 편집자(나 · 다른 사람 · 떠난 사람도) · 팀스페이스는 루트의 부모(아래 페이지도) ·
 *      멤버가 아니면 따로 공유받은 페이지가 있어도 0건(없는 팀스페이스와 같은 답) · 보관되면 0건 · 요금제가 허락하지 않으면 `plan_required`
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { type Actor, type Fixture, createBareWorkspace, createUser, joinAs, makeFixture, probeDatabase } from '../testing/db-fixtures.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { trashPage } from '../block/trash.ts'
import { query } from '../db/pool.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { addTeamspaceMember, archiveTeamspace, createTeamspace } from '../workspace/teamspace.ts'
import { searchPages, DEFAULT_SEARCH_LIMIT, normalizeQuery } from './search.ts'
import type { BlockId } from '../ids.ts'
import type { EditorDoc } from '../editor/document.ts'
import { textRun } from '../contracts/rich-text.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let other: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  other = await joinAs(fx.workspaceId, await createUser('다른 멤버'), 'member')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const docOf = (...texts: string[]): EditorDoc => ({
  blocks: texts.map((t) => ({
    id: randomUUID(),
    type: 'paragraph' as const,
    title: t === '' ? [] : [textRun(t)],
  })),
})

/** 제목 + 본문을 가진 페이지. 색인은 저장 시점에 동기로 들어간다. */
const pageWith = async (
  title: string,
  body: string[] = [],
  parentPageId?: BlockId,
): Promise<BlockId> => {
  const page = (
    await createPage(fx.owner.ctx, {
      title: titleFromPlainText(title),
      ...(parentPageId ? { parentPageId } : {}),
    })
  ).id
  if (body.length > 0) {
    const saved = await savePageBody(fx.owner.ctx, page, docOf(...body))
    assert.equal(saved.ok, true, '본문 저장이 실패했다')
  }
  return page
}

/**
 * 이 페이지를 소유자만 볼 수 있게 만든다.
 *
 * **순서가 중요하고, 결과를 반드시 단언한다.** `revokeAccess` 는 그 페이지를
 * 아무도 관리할 수 없게 되는 회수를 `would_orphan` 으로 **거부한다.** 그래서
 * 소유자에게 먼저 직접 부여하고 그다음 `workspace_everyone` 을 회수해야 한다.
 *
 * 처음 이 테스트를 쓸 때 순서를 뒤집었고, 거부된 결과를 단언하지 않아서
 * **"볼 수 없는 페이지가 검색에 샌다"는 거짓 실패**를 봤다. 권한은 멀쩡했고
 * 테스트가 틀렸다. 조용한 거부가 보안 테스트를 통과시키는 일이 없도록, 여기서
 * 세 단계 모두를 단언한다.
 */
const makePrivate = async (page: BlockId): Promise<void> => {
  const cut = await stopInheriting(fx.owner.ctx, page)
  assert.equal(cut.ok, true, `stopInheriting 실패: ${cut.ok === false ? cut.reason : ''}`)

  const granted = await grantAccess(
    fx.owner.ctx,
    page,
    { type: 'user', id: fx.owner.userId },
    'full_access',
  )
  assert.equal(granted.ok, true, `grantAccess 실패: ${granted.ok === false ? granted.reason : ''}`)

  const revoked = await revokeAccess(fx.owner.ctx, page, {
    type: 'workspace_everyone',
    id: null,
  })
  assert.equal(revoked.ok, true, `revokeAccess 실패: ${revoked.ok === false ? revoked.reason : ''}`)
}

/** 결과의 pageId 목록. */
const idsOf = async (actor: Actor, query: string, limit?: number): Promise<string[]> => {
  const out = await searchPages(actor.ctx, { query, ...(limit ? { limit } : {}) })
  assert.equal(out.ok, true, `검색이 거부됐다: ${out.ok === false ? out.reason : ''}`)
  return out.ok ? out.results.results.map((r) => r.pageId) : []
}

describe('기본 검색', () => {
  test('제목으로 찾는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // 토큰을 고유하게 만든다 — 같은 워크스페이스를 모든 테스트가 공유하므로
    // 흔한 말로 찾으면 다른 테스트가 만든 페이지가 섞인다.
    const token = `고유토큰${randomUUID().slice(0, 8)}`
    const target = await pageWith(token)

    assert.deepEqual(await idsOf(fx.owner, token), [target])
  })

  test('본문으로 찾는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `본문토큰${randomUUID().slice(0, 8)}`
    const target = await pageWith('평범한 제목', [`문단 안에 ${token} 이 있다`])

    assert.deepEqual(await idsOf(fx.owner, token), [target])
  })

  test('★ 한국어가 조사를 넘어 검색된다 — tsvector 단일 축이면 여기서 죽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `조사시험${randomUUID().slice(0, 6)}`
    const target = await pageWith('조사 시험', [`${token}이 빠르다`])

    // `'…'` 로 찾으면 `'…이'` 가 걸려야 한다. simple analyzer 로는 안 된다
    // (마이그레이션 0012 머리말의 실측) — pg_bigm 축이 하는 일이다.
    assert.deepEqual(await idsOf(fx.owner, token), [target])
  })

  test('★ 영문도 찾는다 (라틴 축 — tsvector)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `quarterly${randomUUID().slice(0, 6).replace(/[^a-z]/g, 'x')}`
    const target = await pageWith('Report', [`the ${token} numbers are in`])

    assert.deepEqual(await idsOf(fx.owner, token), [target])
  })

  test('영문 대소문자를 구분하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `MixedCase${randomUUID().slice(0, 6).replace(/[^a-zA-Z]/g, 'x')}`
    const target = await pageWith('대소문자', [token])

    assert.deepEqual(await idsOf(fx.owner, token.toLowerCase()), [target])
  })

  test('없는 말은 0건 — 던지지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    assert.deepEqual(await idsOf(fx.owner, `없는말${randomUUID()}`), [])
  })

  test('★ LIKE 메타문자가 와일드카드로 해석되지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const target = await pageWith('퍼센트', ['할인율은 50% 이다'])
    // `%` 가 와일드카드로 새면 아무 페이지나 걸린다.
    const hits = await idsOf(fx.owner, '50%')
    assert.deepEqual(hits, [target])

    // `_` 도 마찬가지다 — 한 글자 와일드카드로 새면 '50%' 페이지가 걸린다.
    assert.deepEqual(await idsOf(fx.owner, '5_%'), [])
  })
})

describe('짧은 쿼리 — 0건과 구분한다 (F-07-01 빈 상태)', () => {
  test('★ 빈 쿼리는 질의하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const out = await searchPages(fx.owner.ctx, { query: '' })
    assert.equal(out.ok, false)
    if (!out.ok) assert.equal(out.reason, 'query_too_short')
  })

  test('공백만 입력도 마찬가지다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const out = await searchPages(fx.owner.ctx, { query: '   ' })
    assert.equal(out.ok, false)
  })

  test('★ 한국어 한 글자는 유효하다 — 영문 기준으로 막으면 한국어 검색이 죽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const out = await searchPages(fx.owner.ctx, { query: '책' })
    assert.equal(out.ok, true, '한국어 1자가 거부됐다')
  })

  test('영문 한 글자는 막는다 (워크스페이스 전체가 걸린다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const out = await searchPages(fx.owner.ctx, { query: 'a' })
    assert.equal(out.ok, false)
    if (!out.ok) {
      assert.ok(out.reason === 'query_too_short')
      assert.equal(out.minLength, 2)
      assert.equal(out.script, 'latin')
    }
  })
})

describe('★ 권한 — 보안 경계 (F-07-07)', () => {
  test('★ 볼 수 없는 페이지는 결과에 나타나지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `비밀토큰${randomUUID().slice(0, 8)}`
    const secret = await pageWith('비밀 페이지', [`${token} 이 적혀 있다`])

    // 소유자는 찾는다.
    assert.deepEqual(await idsOf(fx.owner, token), [secret])

    // 상속을 끊고 workspace_everyone 의 권한을 회수하면 다른 멤버는 못 본다.
    await makePrivate(secret)

    assert.deepEqual(await idsOf(other, token), [], '볼 수 없는 페이지가 검색에 새고 있다')
    // 소유자는 여전히 찾는다 — 회수가 과하게 걸리지 않았다.
    assert.deepEqual(await idsOf(fx.owner, token), [secret])
  })

  test('★ 제목만으로도 새지 않는다 — 존재 사실조차 노출 금지', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `제목만비밀${randomUUID().slice(0, 8)}`
    const secret = await pageWith(token)

    await makePrivate(secret)

    const out = await searchPages(other.ctx, { query: token })
    assert.equal(out.ok, true)
    if (out.ok) {
      assert.equal(out.results.results.length, 0)
      // 건수도 0이어야 한다 — F-07-07: "결과 건수 노출: 필터 적용 후 집계."
      assert.equal(out.results.has_more, false)
    }
  })

  test('★ 권한을 다시 주면 다시 보인다 — 색인을 지우는 설계가 아니다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `되돌리기${randomUUID().slice(0, 8)}`
    const page = await pageWith('되돌릴 페이지', [token])

    await makePrivate(page)
    assert.deepEqual(await idsOf(other, token), [])

    const back = await grantAccess(
      fx.owner.ctx,
      page,
      { type: 'user', id: other.userId },
      'full_access',
    )
    assert.equal(back.ok, true)
    assert.deepEqual(await idsOf(other, token), [page], '권한을 돌려줬는데 안 보인다')
  })

  test('★ 하위 페이지도 상속을 따라 걸러진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `자손토큰${randomUUID().slice(0, 8)}`
    const parent = await pageWith('막을 부모')
    const child = await pageWith('자식', [token], parent)

    assert.deepEqual(await idsOf(other, token), [child])

    // 부모에서 끊고 회수하면 자식도 같은 스코프라 함께 사라진다.
    await makePrivate(parent)

    assert.deepEqual(await idsOf(other, token), [], '부모를 막았는데 자식이 검색된다')
  })
})

describe('휴지통', () => {
  test('★ 휴지통에 간 페이지는 검색되지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `버릴토큰${randomUUID().slice(0, 8)}`
    const page = await pageWith('버릴 페이지', [token])
    assert.deepEqual(await idsOf(fx.owner, token), [page])

    await trashPage(fx.owner.ctx, page)
    assert.deepEqual(await idsOf(fx.owner, token), [], '휴지통 페이지가 검색된다')
  })
})

describe('랭킹 — 제목 우선, 그다음 최근 수정순', () => {
  test('★ 제목이 걸린 페이지가 본문만 걸린 페이지보다 앞에 온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `순서토큰${randomUUID().slice(0, 8)}`
    // 본문 매칭을 **먼저** 만든다. 최근 수정순만이면 이쪽이 앞에 와야 하므로,
    // 제목 우선이 실제로 이기는지 보인다.
    const bodyOnly = await pageWith('본문만 걸리는 페이지', [`${token} 이 본문에 있다`])
    const titleHit = await pageWith(`${token} 제목이다`)

    const hits = await idsOf(fx.owner, token)
    assert.equal(hits.length, 2)
    assert.equal(hits[0], titleHit, '제목 일치가 1위가 아니다')
    assert.equal(hits[1], bodyOnly)
  })

  test('제목 일치끼리는 최근 수정순이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `최신순${randomUUID().slice(0, 8)}`
    const older = await pageWith(`${token} 먼저`)
    const newer = await pageWith(`${token} 나중`)

    const hits = await idsOf(fx.owner, token)
    assert.deepEqual(hits, [newer, older])
  })

  test('titleHit 플래그가 결과에 실린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `플래그${randomUUID().slice(0, 8)}`
    await pageWith(`${token} 제목`)
    await pageWith('다른 제목', [token])

    const out = await searchPages(fx.owner.ctx, { query: token })
    assert.equal(out.ok, true)
    if (out.ok) {
      assert.deepEqual(
        out.results.results.map((r) => r.titleHit),
        [true, false],
      )
    }
  })
})

describe('스니펫 · breadcrumb', () => {
  test('스니펫은 일치 지점 주변을 보여준다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `스니펫${randomUUID().slice(0, 8)}`
    await pageWith('스니펫 시험', [`${'머리말 '.repeat(40)}${token} 그리고 뒤에 오는 말`])

    const out = await searchPages(fx.owner.ctx, { query: token })
    assert.equal(out.ok, true)
    if (out.ok) {
      const snip = out.results.results[0]?.snippet ?? ''
      assert.ok(snip.includes(token), `스니펫에 일치 지점이 없다: ${snip}`)
      // 본문 앞부분을 그대로 준 것이 아니어야 한다.
      assert.ok(!snip.startsWith('머리말 머리말 머리말 머리말 머리말 머리말 머리말 머리말 머리말 머리말 머리말'))
    }
  })

  test('제목만 걸린 페이지의 스니펫은 본문 앞부분이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `제목만${randomUUID().slice(0, 8)}`
    await pageWith(`${token} 제목`, ['본문의 첫 문장이다'])

    const out = await searchPages(fx.owner.ctx, { query: token })
    assert.equal(out.ok, true)
    if (out.ok) assert.equal(out.results.results[0]?.snippet, '본문의 첫 문장이다')
  })

  test('★ breadcrumb 은 조인으로 만든다 — 조상 제목을 바꾸면 따라온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `경로토큰${randomUUID().slice(0, 8)}`
    const root = await pageWith('조상 제목')
    const mid = await pageWith('중간', [], root)
    await pageWith(`${token} 손자`, [], mid)

    const out = await searchPages(fx.owner.ctx, { query: token })
    assert.equal(out.ok, true)
    if (out.ok) {
      const trail = out.results.results[0]?.breadcrumb ?? []
      // 루트 → 부모 순이다.
      assert.deepEqual(
        trail.map((b) => b.title),
        ['조상 제목', '중간'],
      )
    }

    const { renamePage } = await import('../block/page.ts')
    await renamePage(fx.owner.ctx, root, titleFromPlainText('바뀐 조상'))

    const again = await searchPages(fx.owner.ctx, { query: token })
    assert.equal(again.ok, true)
    if (again.ok) {
      assert.equal(again.results.results[0]?.breadcrumb[0]?.title, '바뀐 조상')
    }
  })

  test('★ 볼 수 없는 조상은 결과의 경로에 없다 — 따로 공유받은 하위 페이지를 찾은 사람(머리의 경로와 같은 규칙 · §3.3-100)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // 8c-2 가 찾았다 — #76 은 머리의 경로(`listAncestors`)만 막았고, 검색 결과의 경로는 조상의 제목을 권한 없이 읽었다.
    const token = `숨은조상${randomUUID().slice(0, 8)}`
    const root = (await createPage(fx.owner.ctx, { title: titleFromPlainText('기밀 조상 제목'), privateTop: true })).id
    const mid = await pageWith('기밀 중간 제목', [], root)
    const leaf = await pageWith(`${token} 공유한 잎`, [], mid)
    const granted = await grantAccess(fx.owner.ctx, leaf, { type: 'user', id: other.userId }, 'view')
    assert.equal(granted.ok, true, `grantAccess 실패: ${granted.ok === false ? granted.reason : ''}`)

    const seen = await searchPages(other.ctx, { query: token })
    assert.equal(seen.ok, true)
    if (seen.ok) {
      assert.deepEqual(seen.results.results.map((r) => r.pageId), [leaf], '전제 — 공유받은 잎은 찾힌다')
      assert.deepEqual(seen.results.results[0]?.breadcrumb, [], `볼 수 없는 조상이 경로에 실렸다: ${JSON.stringify(seen.results.results[0]?.breadcrumb)}`)
    }
    const owner = await searchPages(fx.owner.ctx, { query: token })
    assert.equal(owner.ok, true)
    if (owner.ok) assert.deepEqual(owner.results.results[0]?.breadcrumb.map((b) => b.title), ['기밀 조상 제목', '기밀 중간 제목'])
  })

  test('루트 페이지의 breadcrumb 은 빈 배열이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `루트토큰${randomUUID().slice(0, 8)}`
    await pageWith(`${token} 루트`)

    const out = await searchPages(fx.owner.ctx, { query: token })
    assert.equal(out.ok, true)
    if (out.ok) assert.deepEqual(out.results.results[0]?.breadcrumb, [])
  })
})

describe('★ 페이지네이션 — 권한 때문에 깨지지 않는다 (F-07-07)', () => {
  test('★ 요청한 수만큼 채워 돌려준다 — post-filter 면 이게 모자란다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `페이징${randomUUID().slice(0, 8)}`
    const mine: string[] = []
    // 볼 수 있는 것 5개와 볼 수 없는 것 5개를 섞는다. post-filter 라면
    // "5건 요청 → 2~3건 반환"이 된다.
    for (let i = 0; i < 5; i += 1) mine.push(await pageWith(`${token} 보임 ${i}`))
    for (let i = 0; i < 5; i += 1) {
      await makePrivate(await pageWith(`${token} 숨김 ${i}`))
    }

    const out = await searchPages(other.ctx, { query: token, limit: 5 })
    assert.equal(out.ok, true)
    if (out.ok) {
      assert.equal(out.results.results.length, 5, '권한 필터가 페이지를 비웠다')
      for (const hit of out.results.results) {
        assert.ok(mine.includes(hit.pageId), '숨긴 페이지가 결과에 있다')
      }
    }
  })

  test('★ 커서로 끝까지 읽으면 중복·누락이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `커서${randomUUID().slice(0, 8)}`
    const made = new Set<string>()
    for (let i = 0; i < 7; i += 1) made.add(await pageWith(`${token} ${i}`))

    const seen: string[] = []
    let cursor: string | null = null
    for (let guard = 0; guard < 10; guard += 1) {
      const out = await searchPages(fx.owner.ctx, { query: token, limit: 3, cursor })
      assert.equal(out.ok, true)
      if (!out.ok) break
      seen.push(...out.results.results.map((r) => r.pageId))
      cursor = out.results.next_cursor
      if (cursor === null) break
    }

    assert.equal(seen.length, 7, `7건이어야 하는데 ${seen.length}건을 읽었다`)
    assert.equal(new Set(seen).size, 7, '중복이 있다')
    assert.deepEqual(new Set(seen), made)
  })

  test('마지막 페이지의 next_cursor 는 null 이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `마지막${randomUUID().slice(0, 8)}`
    await pageWith(`${token} 하나`)

    const out = await searchPages(fx.owner.ctx, { query: token, limit: 10 })
    assert.equal(out.ok, true)
    if (out.ok) {
      assert.equal(out.results.next_cursor, null)
      assert.equal(out.results.has_more, false)
    }
  })

  test('손상된 커서는 처음부터 읽는다 — 던지지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const token = `손상커서${randomUUID().slice(0, 8)}`
    const page = await pageWith(`${token} 하나`)

    const out = await searchPages(fx.owner.ctx, { query: token, cursor: 'not-a-cursor!!' })
    assert.equal(out.ok, true)
    if (out.ok) assert.deepEqual(out.results.results.map((r) => r.pageId), [page])
  })

  test('limit 은 상한을 넘지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const out = await searchPages(fx.owner.ctx, { query: '검색', limit: 9999 })
    assert.equal(out.ok, true)
    // 상한 자체는 단위 테스트로 보고, 여기서는 거부되지 않는 것만 본다.
  })
})

describe('★ 쿼리 문법 — 두 축이 같은 뜻으로 읽는다 (8l-1 · F-07-02)', () => {
  const tag = () => randomUUID().slice(0, 6)

  test('★ 공백은 AND — 떨어져 있어도 둘 다 있으면 걸리고 하나만 있으면 아니다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const a = `가람${tag()}`
    const b = `나래${tag()}`
    const both = await pageWith('둘 다', [`${a} 그리고 한참 뒤에 ${b}`])
    await pageWith('하나만', [`${a} 만 있다`])
    assert.deepEqual(await idsOf(fx.owner, `${a} ${b}`), [both])
  })

  test('★ 구절은 붙어 있을 때만 · 제외는 그 말이 있는 문서를 뺀다 · OR 는 대안', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const x = tag()
    const near = await pageWith('붙음', [`주간${x} 보고${x} 를 쓴다`])
    const far = await pageWith('떨어짐', [`주간${x} 회의와 보고${x}`])
    assert.deepEqual(await idsOf(fx.owner, `"주간${x} 보고${x}"`), [near])
    assert.deepEqual((await idsOf(fx.owner, `주간${x} 보고${x}`)).sort(), [near, far].sort(), '따옴표가 없으면 둘 다')
    assert.deepEqual(await idsOf(fx.owner, `주간${x} -회의`), [near], '제외')
    const titleOnly = await pageWith(`초안${x} 제목뿐`)
    assert.deepEqual(await idsOf(fx.owner, `초안${x} -없는말${x}`), [titleOnly], '본문이 없는 문서가 제외 때문에 사라지지 않는다')
    const third = await pageWith('대안', [`다른말${x} 이 있다`])
    assert.deepEqual((await idsOf(fx.owner, `보고${x} OR 다른말${x}`)).sort(), [near, far, third].sort())
  })

  test('찾는 말이 없는 쿼리(제외만)는 질의하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const out = await searchPages(fx.owner.ctx, { query: '-초안 -메모' })
    assert.equal(out.ok, false)
    assert.equal(out.ok === false && out.reason, 'query_too_short')
  })

  test('★ 제목이 걸렸다 = 모든 절이 제목에 있다 · 스니펫은 첫 말 주변', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const x = tag()
    const titled = await pageWith(`설계${x} 검토${x}`)
    const mixed = await pageWith(`설계${x} 만 제목`, [`${'앞'.repeat(80)} 검토${x} 는 본문에`])
    const out = await searchPages(fx.owner.ctx, { query: `설계${x} 검토${x}` })
    assert.ok(out.ok)
    const hits = out.results.results
    assert.deepEqual(hits.map((h) => [h.pageId, h.titleHit]), [[titled, true], [mixed, false]])

    // 앞부분(160자)보다 길게 — 닻이 없으면 스니펫은 앞부분이라 첫 말이 들어갈 수 없다(반사실이 처음엔 살아남았다)
    const body = await pageWith('닻', [`${'앞'.repeat(200)} 닻말${x} 그리고 둘째${x}`])
    const anchored = await searchPages(fx.owner.ctx, { query: `닻말${x} 둘째${x}` })
    assert.ok(anchored.ok)
    const snippet = anchored.results.results.find((h) => h.pageId === body)?.snippet ?? ''
    assert.ok(snippet.includes(`닻말${x}`), `스니펫이 첫 말 주변이 아니다: ${snippet.slice(0, 40)}`)
  })

  test('라틴 축도 같은 뜻 — 공백 AND · 제외(websearch_to_tsquery)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = (n: string) => `${n}${randomUUID().slice(0, 6).replace(/[^a-z]/g, 'q')}`
    const alpha = w('alpha')
    const beta = w('beta')
    const both = await pageWith('Latin both', [`${alpha} lorem ipsum ${beta}`])
    const one = await pageWith('Latin one', [`${alpha} only`])
    assert.deepEqual(await idsOf(fx.owner, `${alpha} ${beta}`), [both])
    assert.deepEqual(await idsOf(fx.owner, `${alpha} -${beta}`), [one])
  })
})

describe('★ 랭킹 · 정렬 (8l-2 · F-07-02)', () => {
  const tag = () => randomUUID().slice(0, 6)
  const ordered = async (actor: Actor, query: string, sort?: string, limit?: number) => {
    const out = await searchPages(actor.ctx, { query, ...(sort ? { sort } : {}), ...(limit ? { limit } : {}) })
    assert.ok(out.ok, '검색이 거부됐다')
    return out.results
  }
  /** 색인의 시각을 정한다 — 편집 · 만든 때(검사만의 지름길). */
  const setTimes = (page: BlockId, created: string, edited: string) =>
    query(`UPDATE search_document SET created_at = $2::timestamptz, last_edited_at = $3::timestamptz WHERE doc_id = $1`, [page, created, edited])
  const visit = (userId: string, page: BlockId, daysAgo: number) =>
    query(
      `INSERT INTO recent_visit (user_id, workspace_id, block_id, last_visited_at, visit_count)
       VALUES ($1, $2, $3, now() - ($4 || ' days')::interval, 1)
       ON CONFLICT (user_id, block_id) DO UPDATE SET last_visited_at = EXCLUDED.last_visited_at`,
      [userId, fx.workspaceId, page, String(daysAgo)],
    )

  test('★ 가장 잘 맞는 순 — 제목이 정확히 같다 > 모든 절이 제목에 > 본문만 · 단계가 최근 편집을 이긴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const x = tag()
    const exact = await pageWith(`순위${x}`)
    const contains = await pageWith(`순위${x} 회의록`)
    const body = await pageWith('평범', [`본문에 순위${x} 가 있다`])
    await setTimes(exact, '2026-01-01', '2026-01-01')
    await setTimes(contains, '2026-01-02', '2026-01-02')
    await setTimes(body, '2026-01-03', '2026-01-03')
    const hits = (await ordered(fx.owner, `순위${x}`)).results.map((h) => h.pageId)
    assert.deepEqual(hits, [exact, contains, body])
  })

  test('★ 내가 30일 안에 연 페이지가 같은 단계 안에서 앞선다 — 남의 방문 · 오래된 방문은 세지 않는다 · 단계는 넘지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const x = tag()
    const older = await pageWith(`방문${x} 하나`)
    const newer = await pageWith(`방문${x} 둘`)
    const bodyOnly = await pageWith('본문만', [`방문${x} 은 본문에`])
    await setTimes(older, '2026-01-01', '2026-01-01')
    await setTimes(newer, '2026-01-02', '2026-01-02')
    await setTimes(bodyOnly, '2026-01-03', '2026-01-03')
    const ids = async () => (await ordered(fx.owner, `방문${x}`)).results.map((h) => h.pageId)
    assert.deepEqual(await ids(), [newer, older, bodyOnly], '방문 전 — 최근 편집')

    const other = await joinAs(fx.workspaceId, await createUser('남의 방문'), 'member')
    await visit(other.userId, older, 1)
    await visit(fx.owner.userId, older, 45)
    assert.deepEqual(await ids(), [newer, older, bodyOnly], '남의 방문 · 45일 전 방문은 세지 않는다')

    await visit(fx.owner.userId, older, 2)
    await visit(fx.owner.userId, bodyOnly, 1)
    assert.deepEqual(await ids(), [older, newer, bodyOnly], '내 최근 방문은 앞선다 — 본문만 걸린 것은 제목 단계를 넘지 않는다')
  })

  test('★ 편집 · 만든 때의 오름 · 내림 — 단계를 보지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const x = tag()
    const a = await pageWith(`시각${x}`)
    const b = await pageWith('본문', [`시각${x}`])
    const c = await pageWith(`시각${x} 셋`)
    // 만든 순서 a · b · c / 편집 순서 c · a · b
    await setTimes(a, '2026-01-01', '2026-02-02')
    await setTimes(b, '2026-01-02', '2026-02-03')
    await setTimes(c, '2026-01-03', '2026-02-01')
    const ids = async (sort: string) => (await ordered(fx.owner, `시각${x}`, sort)).results.map((h) => h.pageId)
    assert.deepEqual(await ids('created_asc'), [a, b, c])
    assert.deepEqual(await ids('created_desc'), [c, b, a])
    assert.deepEqual(await ids('edited_asc'), [c, a, b])
    assert.deepEqual(await ids('edited_desc'), [b, a, c])
    assert.deepEqual(await ids('nonsense'), await ids('best'), '모르는 정렬은 가장 잘 맞는 순')
  })

  test('★ 오름차순도 커서로 끝까지 — 중복 · 누락이 없다 · 다른 정렬의 커서는 처음부터', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const x = tag()
    const pages = [await pageWith(`커서${x} 1`), await pageWith(`커서${x} 2`), await pageWith(`커서${x} 3`)]
    for (const [i, p] of pages.entries()) await setTimes(p, `2026-03-0${i + 1}`, `2026-03-0${i + 1}`)
    const seen: string[] = []
    let cursor: string | null = null
    for (let i = 0; i < 5; i += 1) {
      const out = await searchPages(fx.owner.ctx, { query: `커서${x}`, sort: 'created_asc', limit: 1, cursor })
      assert.ok(out.ok)
      seen.push(...out.results.results.map((h) => h.pageId))
      cursor = out.results.next_cursor
      if (cursor === null) break
    }
    assert.deepEqual(seen, pages)

    const first = await searchPages(fx.owner.ctx, { query: `커서${x}`, sort: 'best', limit: 1 })
    assert.ok(first.ok && first.results.next_cursor !== null)
    const switched = await searchPages(fx.owner.ctx, { query: `커서${x}`, sort: 'created_asc', limit: 1, cursor: first.results.next_cursor })
    assert.ok(switched.ok)
    assert.deepEqual(switched.results.results.map((h) => h.pageId), [pages[0]], '다른 정렬의 커서로 이상한 자리에서 시작했다')
  })
})

describe('normalizeQuery', () => {
  test('공백을 접고 다듬는다', () => {
    assert.equal(normalizeQuery('  여러   공백  '), '여러 공백')
  })

  test('문자열이 아니면 빈 문자열', () => {
    assert.equal(normalizeQuery(null), '')
    assert.equal(normalizeQuery(42), '')
  })

  test('기본 결과 수가 상식적인 범위다', () => {
    assert.ok(DEFAULT_SEARCH_LIMIT > 0 && DEFAULT_SEARCH_LIMIT <= 50)
  })
})

// ── ⑥ 필터 ────────────────────────────────────────────────────────────

describe('⑥ ★ 필터(10a-1 · F-07-03)', () => {
  test('제목만 · 내가 만든 · 최근 편집 기간 · 이 페이지 아래 · 검색어 없이 · 권한 스코프 안', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // 새 워크스페이스 — 다른 검사의 페이지가 필터만의 결과에 섞이지 않게
    const ws = await createBareWorkspace('검색 필터')
    const me = await joinAs(ws, await createUser('필터의 나'), 'owner')
    const mate = await joinAs(ws, await createUser('필터의 동료'), 'member')
    const page = async (who: Actor, title: string, body: string[] = [], parentPageId?: BlockId) => {
      const id = (await createPage(who.ctx, { title: titleFromPlainText(title), ...(parentPageId ? { parentPageId } : {}) })).id
      if (body.length > 0) assert.equal((await savePageBody(who.ctx, id, docOf(...body))).ok, true)
      return id
    }
    const titled = await page(me, '분기 회고 문서')
    const bodyOnly = await page(me, '다른 제목', ['본문에만 분기 회고 가 있다'])
    const theirs = await page(mate, '동료의 분기 회고')
    const parent = await page(me, '상위 묶음')
    const child = await page(me, '아래의 분기 회고', [], parent)
    const old = await page(me, '오래된 분기 회고')
    const english = await page(me, 'Quarterly notes', ['release checklist inside the body'])
    await query(`UPDATE search_document SET last_edited_at = now() - interval '40 days', created_at = now() - interval '40 days' WHERE doc_id = $1`, [old])

    const ids = async (input: Parameters<typeof searchPages>[1], who: Actor = me) => {
      const out = await searchPages(who.ctx, input)
      assert.ok(out.ok, JSON.stringify(out))
      return out.ok ? out.results.results.map((r) => r.pageId).sort() : []
    }
    const sorted = (...list: string[]) => [...list].sort()

    assert.deepEqual(await ids({ query: '분기 회고' }), sorted(titled, bodyOnly, theirs, child, old), '전제 — 필터 없이')
    assert.deepEqual(await ids({ query: '분기 회고', filters: { titleOnly: true } }), sorted(titled, theirs, child, old), '제목만 — 본문에만 있는 말은 빠진다')
    assert.deepEqual(await ids({ query: 'release' }), [english], '전제 — 라틴 축은 본문에서 찾는다')
    assert.deepEqual(await ids({ query: 'release', filters: { titleOnly: true } }), [], '라틴 축도 제목만 — 본문에만 있는 말은 빠진다')
    assert.deepEqual(await ids({ query: 'quarterly', filters: { titleOnly: true } }), [english])
    assert.deepEqual(await ids({ query: '분기 회고', filters: { createdBy: 'me' } }), sorted(titled, bodyOnly, child, old), '내가 만든')
    assert.deepEqual(await ids({ query: '분기 회고', filters: { edited: 'month' } }), sorted(titled, bodyOnly, theirs, child), '30일 안에 고친')
    assert.deepEqual(await ids({ query: '분기 회고', filters: { edited: 'year' } }), sorted(titled, bodyOnly, theirs, child, old))
    assert.deepEqual(await ids({ query: '분기 회고', filters: { within: parent } }), [child], '이 페이지 아래 — 그 페이지 자신은 빼고')

    // 검색어 없이 필터로만 — 좁히는 필터가 있으면 찾는다 · 짧은 검색어는 여전히 짧다 · 제목만은 좁히지 않는다
    assert.deepEqual(await ids({ query: '', filters: { within: parent } }), [child])
    assert.deepEqual(await ids({ query: '', filters: { createdBy: 'me', edited: 'month' } }), sorted(titled, bodyOnly, parent, child, english))
    // 라틴 축의 최소는 2자(한글은 1자부터 찾는다 — `minQueryLength`)
    const short = await searchPages(me.ctx, { query: 'a', filters: { createdBy: 'me' } })
    assert.ok(!short.ok && short.reason === 'query_too_short', '짧은 검색어는 필터가 있어도 짧다')
    const titleOnlyAlone = await searchPages(me.ctx, { query: '', filters: { titleOnly: true } })
    assert.ok(!titleOnlyAlone.ok && titleOnlyAlone.reason === 'query_too_short', '제목만으로는 찾지 않는다(빈 상태)')

    // 권한 — 볼 수 없는 페이지 아래를 골라도 그 페이지는 없다(필터도 스코프 안)
    const secret = await page(me, '비밀 묶음')
    const secretChild = await page(me, '비밀 아래 분기 회고', [], secret)
    assert.equal((await stopInheriting(me.ctx, secret)).ok, true)
    assert.equal((await grantAccess(me.ctx, secret, { type: 'user', id: me.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(me.ctx, secret, { type: 'workspace_everyone', id: null })).ok, true)
    assert.deepEqual(await ids({ query: '', filters: { within: secret } }, mate), [], '동료에게는 비밀 아래가 없다')
    assert.deepEqual(await ids({ query: '', filters: { within: secret } }), [secretChild])
  })
})

// ── ⑦ 사람 · 팀스페이스 ─────────────────────────────────────────────────

describe('⑦ ★ 사람 · 팀스페이스(10a-3a · F-07-03)', () => {
  const pageIn = async (who: Actor, title: string, place: { parentPageId?: BlockId; teamspaceId?: string } = {}, body: string[] = []) => {
    const id = (await createPage(who.ctx, { title: titleFromPlainText(title), ...place })).id
    if (body.length > 0) assert.equal((await savePageBody(who.ctx, id, docOf(...body))).ok, true)
    return id
  }
  const idsOf = async (who: Actor, input: Parameters<typeof searchPages>[1]) => {
    const out = await searchPages(who.ctx, input)
    assert.ok(out.ok, JSON.stringify(out))
    return out.ok ? out.results.results.map((r) => r.pageId).sort() : []
  }
  const sorted = (...list: string[]) => [...list].sort()

  test('만든 사람 · 최종 편집자 — 나 · 다른 사람 · 떠난 사람도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const ws = await createBareWorkspace('검색 사람 필터')
    const me = await joinAs(ws, await createUser('사람 필터의 나'), 'owner')
    const mate = await joinAs(ws, await createUser('사람 필터의 동료'), 'member')
    const mine = await pageIn(me, '사람축 회고')
    const theirs = await pageIn(mate, '동료의 사람축 회고')
    // 내가 만들고 동료가 마지막으로 고친 페이지
    const touched = await pageIn(me, '동료가 고친 사람축 회고')
    assert.equal((await savePageBody(mate.ctx, touched, docOf('동료가 고쳤다'))).ok, true)

    assert.deepEqual(await idsOf(me, { query: '사람축' }), sorted(mine, theirs, touched), '전제 — 필터 없이')
    assert.deepEqual(await idsOf(me, { query: '사람축', filters: { createdBy: mate.userId } }), [theirs], '다른 사람이 만든')
    assert.deepEqual(await idsOf(me, { query: '사람축', filters: { createdBy: 'me' } }), sorted(mine, touched))
    assert.deepEqual(await idsOf(me, { query: '사람축', filters: { editedBy: mate.userId } }), sorted(theirs, touched), '최종 편집자 — 만든 사람이 아니다')
    assert.deepEqual(await idsOf(me, { query: '사람축', filters: { editedBy: 'me' } }), [mine])
    assert.deepEqual(await idsOf(mate, { query: '사람축', filters: { editedBy: 'me' } }), sorted(theirs, touched), '"나" 는 찾는 사람이다')
    assert.deepEqual(await idsOf(me, { query: '사람축', filters: { createdBy: 'me', editedBy: mate.userId } }), [touched], '둘을 함께')
    assert.deepEqual(await idsOf(me, { query: '', filters: { editedBy: mate.userId } }), sorted(theirs, touched), '검색어 없이 — 좁히는 필터다')
    assert.deepEqual(await idsOf(me, { query: '사람축', filters: { createdBy: randomUUID() } }), [], '모르는 사람은 0건')

    // 떠난 사람으로도 필터는 계속 동작한다(07 엣지 — 색인의 칸은 id 그대로)
    await query(`UPDATE workspace_member SET status = 'removed', removed_at = now() WHERE workspace_id = $1 AND user_id = $2`, [ws, mate.userId])
    assert.deepEqual(await idsOf(me, { query: '사람축', filters: { createdBy: mate.userId } }), [theirs], '떠난 사람이 만든')
    assert.deepEqual(await idsOf(me, { query: '사람축', filters: { editedBy: mate.userId } }), sorted(theirs, touched), '떠난 사람이 마지막으로 고친')
  })

  test('팀스페이스 — 루트의 부모 · 멤버인 것만 · 보관 · 요금제', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const ws = await createBareWorkspace('검색 팀스페이스 필터')
    const me = await joinAs(ws, await createUser('팀 필터의 나'), 'owner')
    const mate = await joinAs(ws, await createUser('팀 필터의 동료'), 'member')
    await setWorkspacePlan(ws, 'plus')
    const created = await createTeamspace(me.ctx, { name: '검색 팀' })
    const elsewhere = await createTeamspace(me.ctx, { name: '다른 팀' })
    assert.ok(created.ok && elsewhere.ok)
    const team = created.ok ? created.value.id : ''
    const otherTeam = elsewhere.ok ? elsewhere.value.id : ''

    const top = await pageIn(me, '팀축 최상위', { teamspaceId: team })
    const sub = await pageIn(me, '팀축 아래', { parentPageId: top })
    const deep = await pageIn(me, '팀축 더 아래', { parentPageId: sub })
    const outside = await pageIn(me, '다른 팀의 팀축', { teamspaceId: otherTeam })
    const root = await pageIn(me, '워크스페이스 직속 팀축')

    assert.deepEqual(await idsOf(me, { query: '팀축' }), sorted(top, sub, deep, outside, root), '전제 — 필터 없이')
    assert.deepEqual(await idsOf(me, { query: '팀축', filters: { teamspace: team } }), sorted(top, sub, deep), '아래 페이지도 — 루트의 부모로 읽는다')
    assert.deepEqual(await idsOf(me, { query: '', filters: { teamspace: team } }), sorted(top, sub, deep), '검색어 없이 — 좁히는 필터다')
    assert.deepEqual(await idsOf(me, { query: '팀축', filters: { teamspace: otherTeam } }), [outside])
    assert.deepEqual(await idsOf(me, { query: '팀축', filters: { teamspace: randomUUID() } }), [], '없는 팀스페이스')
    assert.deepEqual(await idsOf(me, { query: '팀축', filters: { teamspace: 'all' } }), sorted(top, sub, deep, outside, root), '틀린 모양은 버린다')

    // 멤버가 아니면 — 따로 공유받은 페이지가 있어도 없는 팀스페이스와 같은 답(소속을 캐지 못한다)
    assert.equal((await grantAccess(me.ctx, sub, { type: 'user', id: mate.userId }, 'view')).ok, true)
    assert.ok((await idsOf(mate, { query: '팀축' })).includes(sub), '전제 — 동료는 공유받은 페이지를 찾는다')
    assert.deepEqual(await idsOf(mate, { query: '팀축', filters: { teamspace: team } }), [], '멤버가 아니면 0건')

    // 보관되면 고를 수 없다 — 멤버였고 따로 공유받아 아직 보이는 페이지가 있어도(권한 판정이 가리지 않는 경우)
    assert.equal((await addTeamspaceMember(me.ctx, otherTeam, { type: 'user', id: mate.userId })).ok, true)
    assert.equal((await grantAccess(me.ctx, outside, { type: 'user', id: mate.userId }, 'view')).ok, true)
    assert.deepEqual(await idsOf(mate, { query: '', filters: { teamspace: otherTeam } }), [outside], '전제 — 멤버는 고른다')
    assert.equal((await archiveTeamspace(me.ctx, otherTeam)).ok, true)
    assert.ok((await idsOf(mate, { query: '팀축' })).includes(outside), '전제 — 따로 공유받은 페이지는 보관 뒤에도 보인다')
    assert.deepEqual(await idsOf(mate, { query: '', filters: { teamspace: otherTeam } }), [], '보관된 팀스페이스')

    // 요금제 — 질의를 만드는 곳에서 막는다(필터를 버리고 넓은 결과를 주지 않는다)
    await setWorkspacePlan(ws, 'free')
    const gated = await searchPages(me.ctx, { query: '팀축', filters: { teamspace: team } })
    assert.ok(!gated.ok && gated.reason === 'plan_required', JSON.stringify(gated))
    assert.deepEqual(await idsOf(me, { query: '팀축', filters: { teamspace: 'all' } }), sorted(top, sub, deep, root), '틀린 모양은 필터가 아니다 — 게이트도 없다')
    assert.deepEqual(await idsOf(me, { query: '팀축', filters: { createdBy: 'me' } }), sorted(top, sub, deep, root), '다른 필터는 게이트하지 않는다')
  })
})
