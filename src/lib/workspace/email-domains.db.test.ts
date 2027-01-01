/**
 * 허용 이메일 도메인으로 참여하기 — DJ-1 (F-14-10 ③ · 정본 [보강 DJ-1] · DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 넣기 · 지우기 · 읽기는 소유자의 로그인 세션만 · 공용 메일 · 그 도메인의 멤버가 없음 · 모양 · 열 개 · 바뀔 때만 감사
 *   ② ★ 참여 목록에서 빠지는 경우 — 다른 도메인 · 하위 도메인 · 이미 멤버 · 멈춤 · 나감 · 내보낸 뒤 게스트 · 지운 워크스페이스 · 공용 메일
 *   ③ ★ 새 사람 · 게스트 승격 — `member` · 기본 teamspace · 감사
 *   ④ ★ 끄기와 겹친 참여 — 끈 뒤에 커밋되는 참여가 없다
 *
 * 다른 시험의 사람은 `example.com` 을 쓰므로 여기서는 판마다 새 도메인을 만든다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { query, queryOne } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { normalizeEmailDomain } from './email-domain-rules.ts'
import { addEmailDomain, joinByEmailDomain, listJoinableWorkspaces, readEmailDomains, removeEmailDomain } from './email-domains.ts'
import { admitGuestIn } from './guest.ts'
import { removeMember, leaveWorkspace } from './member.ts'
import { createTeamspace, setDefaultTeamspace } from './teamspace.ts'

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

// ── 도우미 ────────────────────────────────────────────────────────────

const freshDomain = () => `dj1-${randomUUID().slice(0, 12)}.example`

/** 대표 주소가 그 도메인인 사람(검증된 주소만 DB 에 선다). */
async function person(domain: string, name = '사람') {
  const made = await createUser(name)
  const email = `p-${randomUUID().slice(0, 10)}@${domain}`
  await query(`UPDATE user_email SET email = $2 WHERE user_id = $1 AND is_primary`, [made.userId, email])
  return { userId: made.userId, email }
}

async function addAlias(userId: string, email: string) {
  await query(`INSERT INTO user_email (id, user_id, email, verified_at, is_primary, added_at) VALUES ($1, $2, $3, now(), false, now())`, [
    randomUUID(),
    userId,
    email,
  ])
}

/** 도메인 하나 · 그 도메인의 소유자가 있는 워크스페이스. `open` 이면 도메인을 넣어 둔다. */
async function company(open = true, name = '회사') {
  const domain = freshDomain()
  const ws = await createBareWorkspace(name)
  const boss = await joinAs(ws, await person(domain, '대표'), 'owner')
  if (open) assert.deepEqual(await addEmailDomain(boss.ctx, domain), { ok: true, value: null })
  return { domain, ws, boss }
}

const domainsOf = async (ws: string) =>
  (await queryOne<{ d: string[] }>(`SELECT allowed_email_domains AS d FROM workspace WHERE id = $1`, [ws])).d

const memberRows = (ws: string, userId: string) =>
  query<{ role: string; status: string; join_method: string | null }>(
    `SELECT role, status, join_method FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`,
    [ws, userId],
  )

const auditsOf = (ws: string, type: string) =>
  query<{ actor_user_id: string; metadata: Record<string, unknown>; setting_key: string | null; value_before: unknown; value_after: unknown }>(
    `SELECT actor_user_id, metadata, setting_key, value_before, value_after FROM audit_event WHERE workspace_id = $1 AND event_type = $2 ORDER BY occurred_at`,
    [ws, type],
  )

const listed = async (userId: string) => (await listJoinableWorkspaces(userId)).map((w) => w.workspaceId)

// ── 시험 ──────────────────────────────────────────────────────────────

describe('허용 이메일 도메인 (DJ-1)', () => {
  test('★ 앱이 받는 모양과 0230 의 CHECK 가 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const samples = [
      'example.com', 'a.bc', 'dev.example.co.kr', 'a-b.example', 'xn--bj0bj06e.kr', `${'a'.repeat(63)}.com`, `${'a'.repeat(64)}.com`,
      'example.com.', '.example.com', 'a..com', '-a.com', 'a-.com', 'a_b.com', 'localhost', 'a@b.com', 'a b.com', 'Example.com', `${'a.'.repeat(130)}com`, '',
    ]
    for (const sample of samples) {
      const row = await queryOne<{ ok: boolean }>(`SELECT email_domains_well_formed(ARRAY[$1::text]) AS ok`, [sample])
      assert.equal(normalizeEmailDomain(sample) === sample, row.ok, `둘이 어긋난다: ${JSON.stringify(sample)}`)
    }
  })

  test('★ 소유자의 로그인 세션만 — 다른 역할 · 개인 토큰 · 내려간 소유자', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { domain, ws, boss } = await company()
    const others = [
      await joinAs(ws, await person(domain), 'membership_admin'),
      await joinAs(ws, await person(domain), 'member'),
    ]
    // 개인 토큰에서 온 컨텍스트의 모양(`isLoginSession` 이 보는 칸)
    const asToken = { ...boss.ctx, apiToken: { tokenId: randomUUID() } } as unknown as SessionContext
    for (const ctx of [...others.map((o) => o.ctx), asToken]) {
      for (const result of [await readEmailDomains(ctx), await addEmailDomain(ctx, domain), await removeEmailDomain(ctx, domain)]) {
        assert.deepEqual(result, { ok: false, reason: 'forbidden' })
      }
    }
    // 세션을 받은 뒤 내려갔다 — 지금 역할이 이긴다
    await query(`UPDATE workspace_member SET role = 'member' WHERE workspace_id = $1 AND user_id = $2`, [ws, boss.userId])
    assert.deepEqual(await removeEmailDomain(boss.ctx, domain), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await domainsOf(ws), [domain])
  })

  test('★ 넣기의 거부 — 모양 · 공용 · 멤버 없음(게스트 · 멈춘 사람은 세지 않는다) · 열 개 · 바뀔 때만 감사', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { domain, ws, boss } = await company(false)
    assert.deepEqual(await addEmailDomain(boss.ctx, 'someone@a.com'), { ok: false, reason: 'invalid' })
    assert.deepEqual(await addEmailDomain(boss.ctx, 'GMail.com'), { ok: false, reason: 'public_domain' })
    assert.deepEqual(await addEmailDomain(boss.ctx, freshDomain()), { ok: false, reason: 'no_member' })

    const other = freshDomain()
    const guest = await person(other)
    await withTransaction((tx) => admitGuestIn(tx, boss.ctx, guest.userId, 'invite_email'))
    const stopped = await joinAs(ws, await person(other), 'member')
    await query(`UPDATE workspace_member SET status = 'suspended' WHERE workspace_id = $1 AND user_id = $2`, [ws, stopped.userId])
    assert.deepEqual(await addEmailDomain(boss.ctx, other), { ok: false, reason: 'no_member' }, '게스트 · 멈춘 사람뿐이다')

    assert.deepEqual(await auditsOf(ws, 'workspace.setting_changed'), [])
    assert.deepEqual(await addEmailDomain(boss.ctx, ` @${domain.toUpperCase()} `), { ok: true, value: null })
    assert.deepEqual(await addEmailDomain(boss.ctx, domain), { ok: true, value: null }, '이미 있으면 그대로 성공')
    assert.equal((await auditsOf(ws, 'workspace.setting_changed')).length, 1)

    // 별칭으로도 멤버다 — 열 개까지
    for (let i = 0; i < 9; i++) {
      const extra = freshDomain()
      const m = await joinAs(ws, await person(domain), 'member')
      await addAlias(m.userId, `a-${randomUUID().slice(0, 8)}@${extra}`)
      assert.deepEqual(await addEmailDomain(boss.ctx, extra), { ok: true, value: null })
    }
    const eleventh = freshDomain()
    await addAlias(boss.userId, `boss-${randomUUID().slice(0, 8)}@${eleventh}`)
    assert.deepEqual(await addEmailDomain(boss.ctx, eleventh), { ok: false, reason: 'too_many' })
    assert.equal((await domainsOf(ws)).length, 10)

    const read = await readEmailDomains(boss.ctx)
    assert.ok(read.ok)
    assert.deepEqual(read.value.suggestions, [eleventh], '내 이메일 도메인 가운데 아직 없는 것')

    assert.deepEqual(await removeEmailDomain(boss.ctx, domain), { ok: true, value: null })
    assert.deepEqual(await removeEmailDomain(boss.ctx, domain), { ok: true, value: null }, '없어도 성공 · 감사 없음')
    const audits = await auditsOf(ws, 'workspace.setting_changed')
    assert.equal(audits.length, 11)
    const last = audits[10]!
    assert.equal(last.setting_key, 'members.allowed_email_domains')
    assert.ok(String(last.value_before).startsWith(`${domain}, `) && !String(last.value_after).includes(domain))
  })

  test('★ 마지막을 지우면 앞뒤 값이 없음(null) · 제안에 공용 메일은 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { domain, ws, boss } = await company()
    await addAlias(boss.userId, `dj1-${randomUUID().slice(0, 10)}@gmail.com`)
    await removeEmailDomain(boss.ctx, domain)
    const audits = await auditsOf(ws, 'workspace.setting_changed')
    assert.deepEqual([audits[0]!.value_before, audits[1]!.value_after], [null, null])
    const read = await readEmailDomains(boss.ctx)
    assert.ok(read.ok)
    assert.deepEqual(read.value, { domains: [], suggestions: [domain] })
  })

  test('★ 두 소유자가 겹쳐 넣어도 하나를 잃지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { domain, ws, boss } = await company(false)
    const second = freshDomain()
    const boss2 = await joinAs(ws, await person(second), 'owner')
    const results = await Promise.all([addEmailDomain(boss.ctx, domain), addEmailDomain(boss2.ctx, second)])
    assert.ok(results.every((r) => r.ok))
    assert.deepEqual((await domainsOf(ws)).sort(), [domain, second].sort())
  })

  test('★ 참여 — 새 사람은 member · 기본 teamspace · 감사 · 두 번 눌러도 한 번 · 별칭으로도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { domain, ws, boss } = await company(true, '참여 회사')
    const space = await createTeamspace(boss.ctx, { name: '전사' })
    assert.ok(space.ok)
    assert.ok((await setDefaultTeamspace(boss.ctx, space.value.id, true)).ok)

    const newcomer = await person(domain.toUpperCase())
    const shown = await listJoinableWorkspaces(newcomer.userId)
    assert.deepEqual(shown, [{ workspaceId: ws, name: '참여 회사', emoji: null, domain }])

    const both = await Promise.all([joinByEmailDomain(newcomer.userId, ws), joinByEmailDomain(newcomer.userId, ws)])
    assert.deepEqual(both, [{ ok: true, workspaceId: ws }, { ok: true, workspaceId: ws }])
    assert.deepEqual(await memberRows(ws, newcomer.userId), [{ role: 'member', status: 'active', join_method: 'allowed_domain' }])
    const joined = await auditsOf(ws, 'workspace.member_joined')
    assert.equal(joined.length, 1)
    assert.deepEqual([joined[0]!.actor_user_id, joined[0]!.metadata], [newcomer.userId, { role: 'member', via: 'allowed_domain' }])
    const inSpace = await query(`SELECT 1 FROM teamspace_member WHERE teamspace_id = $1 AND principal_type = 'user' AND principal_id = $2`, [space.value.id, newcomer.userId])
    assert.equal(inSpace.length, 1, '기본 teamspace 에 들어간다')
    assert.deepEqual(await listed(newcomer.userId), [], '멤버가 되면 목록에서 빠진다')

    const aliased = await createUser('별칭')
    await addAlias(aliased.userId, `x-${randomUUID().slice(0, 8)}@${domain}`)
    assert.deepEqual(await listed(aliased.userId), [ws])
  })

  test('★ 활성 게스트에게는 보이고 · 참여하면 멤버로 올라간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { domain, ws, boss } = await company()
    const guest = await person(domain)
    await withTransaction((tx) => admitGuestIn(tx, boss.ctx, guest.userId, 'invite_email'))
    assert.deepEqual(await listed(guest.userId), [ws])
    assert.deepEqual(await joinByEmailDomain(guest.userId, ws), { ok: true, workspaceId: ws })
    assert.deepEqual(await memberRows(ws, guest.userId), [{ role: 'member', status: 'active', join_method: 'allowed_domain' }])
    const changed = await auditsOf(ws, 'workspace.member_role_changed')
    assert.deepEqual(changed.at(-1)!.metadata, { from: 'guest', to: 'member', via: 'allowed_domain' })
  })

  test('★ 빠지는 경우 — 목록에도 없고 참여도 같은 말로 거부한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { domain, ws, boss } = await company()
    const refused = async (userId: string, why: string) => {
      assert.ok(!(await listed(userId)).includes(ws), `목록: ${why}`)
      const before = await memberRows(ws, userId)
      assert.deepEqual(await joinByEmailDomain(userId, ws), { ok: false, reason: 'unavailable' }, `참여: ${why}`)
      assert.deepEqual(await memberRows(ws, userId), before, `아무것도 바뀌지 않는다: ${why}`)
    }
    await refused((await person(freshDomain())).userId, '다른 도메인')
    await refused((await person(`dev.${domain}`)).userId, '하위 도메인')

    const noEmail = randomUUID()
    await query(`INSERT INTO "user" (id, name, created_at) VALUES ($1, '미확인', now())`, [noEmail])
    await refused(noEmail, '검증된 이메일이 없다')

    const stopped = await joinAs(ws, await person(domain), 'member')
    await query(`UPDATE workspace_member SET status = 'suspended' WHERE workspace_id = $1 AND user_id = $2`, [ws, stopped.userId])
    await refused(stopped.userId, '멈춘 사람')

    const leaver = await joinAs(ws, await person(domain), 'member')
    assert.ok((await leaveWorkspace(leaver.ctx)).ok)
    await refused(leaver.userId, '나간 사람')

    const removed: Actor = await joinAs(ws, await person(domain), 'member')
    assert.ok((await removeMember(boss.ctx, removed.userId)).ok)
    await refused(removed.userId, '내보낸 사람')
    await withTransaction((tx) => admitGuestIn(tx, boss.ctx, removed.userId, 'invite_email'))
    await refused(removed.userId, '내보낸 뒤 게스트로 돌아온 사람')

    // 없는 워크스페이스 · uuid 가 아닌 값
    const fresh = await person(domain)
    for (const id of [randomUUID(), 'nope']) {
      assert.deepEqual(await joinByEmailDomain(fresh.userId, id), { ok: false, reason: 'unavailable' })
    }
    await query(`UPDATE workspace SET deleted_at = now() WHERE id = $1`, [ws])
    await refused(fresh.userId, '지운 워크스페이스')
  })

  test('★ 도메인은 마지막 @ 뒤다 — 앞부분에 @ 가 든 주소로 남의 회사에 들어오지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { domain, ws, boss } = await company()
    const made = await createUser('꾸민 주소')
    await query(`UPDATE user_email SET email = $2 WHERE user_id = $1 AND is_primary`, [made.userId, `"${randomUUID().slice(0, 8)}@${domain}@x"@${freshDomain()}`])
    assert.deepEqual(await listed(made.userId), [])
    assert.deepEqual(await joinByEmailDomain(made.userId, ws), { ok: false, reason: 'unavailable' })
    // 넣을 때의 "그 도메인의 멤버가 있는가" 도 같은 자리를 읽는다
    const claimed = freshDomain()
    await addAlias(boss.userId, `"${randomUUID().slice(0, 8)}@${claimed}@x"@${freshDomain()}`)
    assert.deepEqual(await addEmailDomain(boss.ctx, claimed), { ok: false, reason: 'no_member' })
  })

  test('★ 공용 메일은 참여 때도 막는다 — DB 에 직접 넣어 둔 gmail.com', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws } = await company(false)
    await query(`UPDATE workspace SET allowed_email_domains = '{gmail.com}' WHERE id = $1`, [ws])
    const outsider = await person('gmail.com')
    assert.ok(!(await listed(outsider.userId)).includes(ws))
    assert.deepEqual(await joinByEmailDomain(outsider.userId, ws), { ok: false, reason: 'unavailable' })
  })

  test('★ 국제화 도메인 — 주소에는 한글, 저장은 퓨니코드', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const domain = `회사${randomUUID().slice(0, 8)}.example`
    const ws = await createBareWorkspace('한글 도메인')
    const boss = await joinAs(ws, await person(domain), 'owner')
    assert.deepEqual(await addEmailDomain(boss.ctx, domain), { ok: true, value: null })
    assert.match((await domainsOf(ws))[0]!, /^xn--/)
    const newcomer = await person(domain)
    assert.deepEqual((await listJoinableWorkspaces(newcomer.userId)).map((w) => [w.workspaceId, w.domain]), [[ws, domain]])
    assert.deepEqual(await joinByEmailDomain(newcomer.userId, ws), { ok: true, workspaceId: ws })
  })

  /** 소유자가 도메인을 지우는 트랜잭션을 연 채로 참여를 부르고, 참여가 워크스페이스 행에서 기다리는 것을 본 뒤 커밋한다. */
  async function joinDuringRemoval(ws: string, userId: string) {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let locked!: () => void
    const holding = new Promise<void>((resolve) => (locked = resolve))
    const removal = withTransaction(async (tx) => {
      await tx.query(`SELECT 1 FROM workspace WHERE id = $1 FOR NO KEY UPDATE`, [ws])
      await tx.query(`UPDATE workspace SET allowed_email_domains = '{}' WHERE id = $1`, [ws])
      locked()
      await gate
    })
    await holding
    const waiting = async () =>
      Number(
        (
          await queryOne<{ n: string }>(
            `SELECT count(*) AS n FROM pg_stat_activity act JOIN pg_locks l ON l.pid = act.pid
              WHERE NOT l.granted AND act.query LIKE 'UPDATE workspace SET acl_epoch%'`,
          )
        ).n,
      )
    const baseline = await waiting()
    let settled = false
    const join = joinByEmailDomain(userId, ws).finally(() => (settled = true))
    try {
      const end = Date.now() + 5000
      while (Date.now() < end && (await waiting()) <= baseline) await new Promise((r) => setTimeout(r, 25))
      assert.ok(!settled && (await waiting()) > baseline, '참여는 지우기를 기다린다(pg_locks)')
    } finally {
      release()
      await removal
    }
    return join
  }

  test('★ 끄기와 겹친 참여 — 끈 뒤에 커밋되는 참여가 없다(새 사람 · 게스트)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    for (const asGuest of [false, true]) {
      const { domain, ws, boss } = await company()
      const who = await person(domain)
      if (asGuest) await withTransaction((tx) => admitGuestIn(tx, boss.ctx, who.userId, 'invite_email'))
      const before = await memberRows(ws, who.userId)
      assert.deepEqual(await joinDuringRemoval(ws, who.userId), { ok: false, reason: 'unavailable' })
      assert.deepEqual(await memberRows(ws, who.userId), before)
      // 게스트로 들인 것의 감사는 남아 있다 — 이 참여가 남긴 것만 없다
      for (const type of ['workspace.member_joined', 'workspace.member_role_changed']) {
        assert.deepEqual((await auditsOf(ws, type)).filter((a) => a.metadata.via === 'allowed_domain'), [], type)
      }
    }
  })

  test('참여와 지우기를 실제로 겹쳐 돌려도 교착이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { domain, ws, boss } = await company()
    for (let i = 0; i < 8; i++) {
      await addEmailDomain(boss.ctx, domain)
      const who = await person(domain)
      const [joined, removed] = await Promise.all([joinByEmailDomain(who.userId, ws), removeEmailDomain(boss.ctx, domain)])
      assert.ok(removed.ok)
      assert.equal((await memberRows(ws, who.userId)).length, joined.ok ? 1 : 0)
    }
  })
})
