/**
 * 프로필 사진 · 프라이버시 토글 둘 (AC-5 · F-14-15 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑬ [AC-5]
 *
 * 이 파일이 지키는 것.
 *
 *   ① 사진 — 형식은 바이트가 정한다(이름 · MIME 이 PNG 라도 HTML 이면 거부) · 빈 파일 · 1 MiB 초과 거부 · 올리면 그 사람의 경로가 서고 그 경로만
 *      바이트를 준다 · 바꾸면 옛 경로가 닫히고 옛 바이트가 지워진다 · 지우면 글자 아바타 · 위임 · API 토큰은 session_required · DB 가 바깥
 *      주소 · 남의 경로를 거부한다(CHECK)
 *   ② 발견 가능성 — 끈 사람의 주소로 워크스페이스를 함께 쓰지 않는 사람이 공유하면 **아무의 것도 아닌 주소와 같은 응답**(대기 초대 · 멤버십
 *      없음 · 볼 수 없음) · 받아들이면 그때 들어온다 · 함께 쓰는 사람은 곧바로 · 켠 사람(기본)도 곧바로
 *   ③ 조회 기록 — 토글은 `analytics_opt_out` 을 뒤집어 쓴다(기본 켬) · 내 최근 방문은 이 토글과 상관없다(남에게 보이는 조회 기록이 아니다)
 *   ④ 내 계정의 설정은 로그인 세션만 — 위임 · API 토큰은 forbidden
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { query, queryOne } from '../db/pool.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import type { BlockId } from '../ids.ts'
import { recordVisit } from '../nav/recent.ts'
import { avatarStorageKey, parseAvatarPath } from '../people/avatar.ts'
import { canViewPage } from '../permissions/effective.ts'
import { readSettings, updateSetting } from '../settings/settings.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { inviteGuestToPage } from '../workspace/guest.ts'
import { acceptInvite } from '../workspace/invite.ts'
import { MAX_AVATAR_BYTES, readAvatarBytes, readProfile, removeAvatar, uploadAvatar } from './profile.ts'
import { resolveSessionContext, type SessionContext } from './session-context.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

/** 바이트를 메모리에 두는 저장소 — 지운 것을 본다. */
const stored = new Map<string, Uint8Array>()
const memory: FileStorage = {
  kind: 'memory',
  put: async (key, bytes) => void stored.set(key, bytes),
  read: async (key) => stored.get(key) ?? null,
  remove: async (key) => void stored.delete(key),
}

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  setFileStorage(memory)
})

after(async () => {
  setFileStorage(null)
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const PNG = (size = 64) => {
  const bytes = new Uint8Array(size)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return bytes
}
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])
const HTML = new TextEncoder().encode('<html><script>alert(1)</script></html>')

const loneUser = async (name: string): Promise<Actor> => joinAs(await createBareWorkspace(`${name}의 곳`), await createUser(name), 'owner')
const notHuman = (ctx: SessionContext) =>
  [
    { ...ctx, apiToken: { tokenId: randomUUID() } },
    { ...ctx, delegation: { automationId: randomUUID() } },
  ] as SessionContext[]

const avatarOf = async (userId: string) => (await queryOne<{ avatar_url: string | null }>(`SELECT avatar_url FROM "user" WHERE id = $1`, [userId])).avatar_url
const fileOf = (path: string) => parseAvatarPath(path)?.file ?? 'x'

describe('프로필 사진 (AC-5 · F-14-15)', () => {
  test('★ ① 형식은 바이트가 정한다 · 빈 파일 · 1 MiB 초과는 거부 · 아무것도 바뀌지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await loneUser('사진의 사람')
    assert.deepEqual(await uploadAvatar(who.ctx, { bytes: HTML }), { ok: false, reason: 'unsupported_type' }, 'HTML 은 이미지가 아니다')
    assert.deepEqual(await uploadAvatar(who.ctx, { bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') }), {
      ok: false,
      reason: 'unsupported_type',
    })
    assert.deepEqual(await uploadAvatar(who.ctx, { bytes: new Uint8Array(0) }), { ok: false, reason: 'empty_file' })
    assert.deepEqual(await uploadAvatar(who.ctx, { bytes: PNG(MAX_AVATAR_BYTES + 1) }), { ok: false, reason: 'too_large' })
    assert.equal(await avatarOf(who.userId), null, '거부된 올리기는 아무것도 쓰지 않는다')
    assert.equal([...stored.keys()].filter((k) => k.startsWith(`avatars/${who.userId}/`)).length, 0, '바이트도 남지 않는다')
  })

  test('★ ① 올리기 · 바꾸기 · 지우기 — 지금 경로만 바이트를 준다 · 옛 바이트는 지워진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await loneUser('사진의 사람')
    const first = await uploadAvatar(who.ctx, { bytes: PNG(MAX_AVATAR_BYTES) })
    assert.ok(first.ok, '상한 그대로는 받는다')
    assert.match(first.value.avatarUrl, new RegExp(`^/api/avatars/${who.userId}/[A-Za-z0-9_-]{22}\\.png$`))
    assert.equal(await avatarOf(who.userId), first.value.avatarUrl)
    assert.equal((await readAvatarBytes(who.userId, fileOf(first.value.avatarUrl)))?.byteLength, MAX_AVATAR_BYTES)
    assert.deepEqual(await readProfile(who.ctx), { name: '사진의 사람', avatarUrl: first.value.avatarUrl })

    const second = await uploadAvatar(who.ctx, { bytes: JPEG })
    assert.ok(second.ok)
    assert.match(second.value.avatarUrl, /\.jpg$/, '확장자는 바이트의 형식')
    assert.notEqual(second.value.avatarUrl, first.value.avatarUrl, '올릴 때마다 주소가 바뀐다')
    assert.equal(await readAvatarBytes(who.userId, fileOf(first.value.avatarUrl)), null, '옛 주소는 닫힌다')
    assert.equal(stored.has(avatarStorageKey(who.userId, fileOf(first.value.avatarUrl))), false, '옛 바이트는 지워진다')
    // 옛 바이트를 지우는 것이 실패해 저장소에 남아도(`dropAvatarBytes` 는 던지지 않는다) 옛 주소는 열리지 않는다 — 문은 DB 의 지금 경로다
    stored.set(avatarStorageKey(who.userId, fileOf(first.value.avatarUrl)), PNG(16))
    assert.equal(await readAvatarBytes(who.userId, fileOf(first.value.avatarUrl)), null, '바이트가 남아도 옛 주소는 닫힌다')
    stored.delete(avatarStorageKey(who.userId, fileOf(first.value.avatarUrl)))
    assert.ok(await readAvatarBytes(who.userId, fileOf(second.value.avatarUrl)))

    const other = await loneUser('남')
    assert.equal(await readAvatarBytes(other.userId, fileOf(second.value.avatarUrl)), null, '남의 id 로는 열리지 않는다')

    assert.deepEqual(await removeAvatar(who.ctx), { ok: true, value: null })
    assert.equal(await avatarOf(who.userId), null)
    assert.equal(await readAvatarBytes(who.userId, fileOf(second.value.avatarUrl)), null)
    assert.equal(stored.has(avatarStorageKey(who.userId, fileOf(second.value.avatarUrl))), false)
    assert.deepEqual(await removeAvatar(who.ctx), { ok: true, value: null }, '없어도 성공')
  })

  test('★ ① 위임 · API 토큰은 session_required · DB 는 바깥 주소 · 남의 경로를 거부한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await loneUser('사진의 사람')
    const other = await loneUser('남')
    for (const ctx of notHuman(who.ctx)) {
      assert.deepEqual(await uploadAvatar(ctx, { bytes: PNG() }), { ok: false, reason: 'session_required' })
      assert.deepEqual(await removeAvatar(ctx), { ok: false, reason: 'session_required' })
    }
    const rejects = async (value: string) =>
      assert.rejects(query(`UPDATE "user" SET avatar_url = $2 WHERE id = $1`, [who.userId, value]), (e: { code?: string; constraint?: string }) =>
        e.code === '23514' && e.constraint === 'ck_user_avatar_url',
      )
    await rejects('https://example.com/a.png')
    await rejects(`/api/avatars/${other.userId}/${'a'.repeat(22)}.png`)
    await rejects(`/api/avatars/${who.userId}/${'a'.repeat(22)}.svg`)
    await query(`UPDATE "user" SET avatar_url = $2 WHERE id = $1`, [who.userId, `/api/avatars/${who.userId}/${'a'.repeat(22)}.webp`])
    assert.equal(await avatarOf(who.userId), `/api/avatars/${who.userId}/${'a'.repeat(22)}.webp`, '자기 경로의 모양은 들어간다')
  })
})

describe('발견 가능성 (AC-5 · F-14-15)', () => {
  async function office() {
    const ws = await createBareWorkspace('공유하는 곳')
    const boss = await joinAs(ws, await createUser('공유하는 사람'), 'owner')
    const page = async () => (await createPage(boss.ctx, { title: titleFromPlainText(`문서 ${randomUUID().slice(0, 6)}`) })).id as BlockId
    return { ws, boss, page }
  }
  const membership = async (ws: string, userId: string) =>
    (await query<{ status: string }>(`SELECT status FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [ws, userId]))[0]?.status ?? null
  const hide = async (who: Actor) => assert.deepEqual(await updateSetting(who.ctx, 'account.discoverable_by_email', false), { ok: true, value: false })

  test('★ ② 끈 사람의 주소 — 워크스페이스를 함께 쓰지 않는 사람에게는 아무의 것도 아닌 주소와 같다(대기 초대 · 멤버십 없음 · 볼 수 없음)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, page } = await office()
    const hidden = await loneUser('숨은 사람')
    await hide(hidden)
    const nobody = `ac5-nobody-${randomUUID().slice(0, 8)}@example.com`

    const toHidden = await inviteGuestToPage(boss.ctx, await page(), hidden.email, 'view')
    const toNobody = await inviteGuestToPage(boss.ctx, await page(), nobody, 'view')
    assert.ok(toHidden.ok && toNobody.ok)
    assert.equal(toHidden.value.as, 'pending', '★ 곧바로 들이지 않는다 — 계정이 있다는 것이 드러나지 않는다')
    assert.equal(toNobody.value.as, 'pending')
    assert.deepEqual(Object.keys(toHidden.value).sort(), Object.keys(toNobody.value).sort(), '응답의 모양이 같다')
    assert.equal(await membership(ws, hidden.userId), null, '멤버십이 생기지 않았다')
    const invites = await query<{ email: string; role: string }>(
      `SELECT email::text AS email, role FROM workspace_invite WHERE workspace_id = $1 AND accepted_at IS NULL ORDER BY created_at`,
      [ws],
    )
    assert.deepEqual(invites.map((i) => [i.email.toLowerCase(), i.role]), [
      [hidden.email.toLowerCase(), 'guest'],
      [nobody, 'guest'],
    ], '남는 행도 같다 — 주소로 기다리는 게스트 초대')

    // 받아들이면 그때 들어온다(동의) — 그 뒤로는 함께 쓰는 사람이다
    assert.ok(toHidden.value.as === 'pending')
    const accepted = await acceptInvite(toHidden.value.token, hidden.userId)
    assert.equal(accepted.ok, true, JSON.stringify(accepted))
    assert.equal(await membership(ws, hidden.userId), 'active')
  })

  test('★ ② 함께 쓰는 사람은 그대로 본다 · 켠 사람(기본)은 누구에게나 곧바로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, page } = await office()
    // 숨은 사람이지만 공유하는 사람과 다른 워크스페이스를 함께 쓴다
    const colleague = await loneUser('동료')
    await hide(colleague)
    await joinAs(colleague.ctx.workspaceId, { userId: boss.userId }, 'member')
    const toColleague = await inviteGuestToPage(boss.ctx, await page(), colleague.email, 'view')
    assert.ok(toColleague.ok)
    assert.deepEqual(toColleague.value, { userId: colleague.userId, as: 'guest', joined: true }, '★ 함께 쓰는 사람에게는 곧바로')

    const open = await loneUser('보이는 사람')
    const toOpen = await inviteGuestToPage(boss.ctx, await page(), open.email, 'view')
    assert.ok(toOpen.ok)
    assert.deepEqual(toOpen.value, { userId: open.userId, as: 'guest', joined: true }, '기본(켬)은 지금까지처럼 곧바로')
    assert.equal(await membership(ws, open.userId), 'active')
  })

  test('② 끈 뒤 이미 들어온 사람(게스트)에게 페이지를 더 주는 것은 곧바로다 — 이미 함께 쓴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, page } = await office()
    const guest = await loneUser('게스트')
    const first = await inviteGuestToPage(boss.ctx, await page(), guest.email, 'view')
    assert.ok(first.ok && first.value.as === 'guest')
    await hide(guest)
    const next = await page()
    const more = await inviteGuestToPage(boss.ctx, next, guest.email, 'comment')
    assert.ok(more.ok)
    assert.deepEqual(more.value, { userId: guest.userId, as: 'guest', joined: false })
    // 그 사람의 세션을 이 워크스페이스로 풀어 본다(픽스처의 joinAs 는 역할을 덮으므로 쓰지 않는다)
    const resolved = await resolveSessionContext(guest.token, boss.ctx.workspaceId)
    assert.ok(resolved.ok)
    assert.equal(await canViewPage(resolved.context, next), true)
  })
})

describe('조회 기록 · 내 계정 설정의 문 (AC-5 · F-14-15)', () => {
  test('★ ③ 조회 기록 — 기본 켬 · 끄면 analytics_opt_out · 내 최근 방문은 그대로 남는다(남에게 보이는 조회 기록이 아니다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await loneUser('조회의 사람')
    const valueOf = async (key: string) => (await readSettings(who.ctx)).find((item) => item.key === key)?.value
    assert.equal(await valueOf('account.show_view_history'), true, '기본 켬')
    assert.equal(await valueOf('account.discoverable_by_email'), true, '기본 켬')

    assert.deepEqual(await updateSetting(who.ctx, 'account.show_view_history', false), { ok: true, value: false })
    assert.equal((await queryOne<{ v: boolean }>(`SELECT analytics_opt_out AS v FROM "user" WHERE id = $1`, [who.userId])).v, true, '17 F-17-03 의 계정 층')
    assert.equal(await valueOf('account.show_view_history'), false)

    const pageId = (await createPage(who.ctx, { title: titleFromPlainText('최근') })).id
    await recordVisit(who.ctx, pageId)
    await recordVisit(who.ctx, pageId)
    const visit = await queryOne<{ n: number }>(`SELECT visit_count AS n FROM recent_visit WHERE user_id = $1 AND block_id = $2`, [who.userId, pageId])
    assert.equal(visit.n, 2, '내 최근 방문은 끈 뒤에도 쌓인다 — 나만 본다')

    assert.deepEqual(await updateSetting(who.ctx, 'account.show_view_history', true), { ok: true, value: true })
    assert.equal((await queryOne<{ v: boolean }>(`SELECT analytics_opt_out AS v FROM "user" WHERE id = $1`, [who.userId])).v, false)
  })

  test('★ ④ 위임 · API 토큰은 내 계정의 설정(프라이버시 둘 · 이름)을 바꾸지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await loneUser('문의 사람')
    for (const ctx of notHuman(who.ctx)) {
      for (const [key, value] of [
        ['account.show_view_history', false],
        ['account.discoverable_by_email', false],
        ['account.name', '토큰의 이름'],
      ] as const) {
        assert.deepEqual(await updateSetting(ctx, key, value), { ok: false, reason: 'forbidden' }, key)
      }
    }
    const row = await queryOne<{ opt_out: boolean; discoverable: boolean; name: string }>(
      `SELECT analytics_opt_out AS opt_out, discoverable_by_email AS discoverable, name FROM "user" WHERE id = $1`,
      [who.userId],
    )
    assert.deepEqual(row, { opt_out: false, discoverable: true, name: '문의 사람' })
  })
})
