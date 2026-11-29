/**
 * 프로필 사진 — 올리기 · 바꾸기 · 지우기 (AC-5 · F-14-15)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑬ [AC-5] · 14-auth-accounts.md F-14-15 *"Settings → {내 이름} → 사진 업로드"*
 *
 *   · **바이트가 형식을 정한다** — 브라우저가 말한 MIME · 파일 이름을 믿지 않고 머리 바이트로 받는 이미지 넷(PNG · JPEG · GIF · WEBP)인지
 *     가린다(`sniffImageMime` — 블록 파일의 길과 같은 함수). SVG 는 받지 않는다. 비면 `empty_file` · `MAX_AVATAR_BYTES` 를 넘으면 `too_large`.
 *   · 저장은 파일 저장소(`file/storage.ts`)의 `avatars/{사람 id}/{새 토큰}.{확장자}` · DB 는 `"user".avatar_url` 에 경로만(CHECK — 0160).
 *     바이트를 먼저 쓰고 DB 를 바꾼다(DB 가 실패하면 쓴 바이트를 치운다) · 커밋 뒤에 옛 사진의 바이트를 지운다(실패해도 사진은 바뀌었다 —
 *     옛 경로는 DB 와 맞지 않아 이미 열리지 않는다).
 *   · **로그인 세션만**(`session_required`) — 위임 · API 토큰 컨텍스트는 사람의 계정 칸을 고치지 못한다(API-1 ② · DB 의 마지막 문은
 *     `tg_human_only_actor` — `"user".avatar_url` 은 0159 부터 사람 전용 칸이다).
 *   · 같은 사람의 두 탭이 동시에 올리면 사람 행을 잠가 줄 세운다 — 나중 것이 이기고 앞의 바이트는 지운다(남는 고아가 없다).
 */

import { randomBytes } from 'node:crypto'

import { withCommandTransaction, withReadTransaction } from '../db/tx.ts'
import { fileStorage } from '../file/storage.ts'
import { extensionFor, sniffImageMime } from '../file/limits.ts'
import { avatarPath, avatarStorageKey, parseAvatarPath, type AvatarExtension } from '../people/avatar.ts'
import { isLoginSession, type SessionContext } from './session-context.ts'

/**
 * 사진 한 장의 상한 — 1 MiB. 화면은 올리기 전에 512px 정사각으로 줄여 보낸다(수십 KB) · 이 상한은 줄이지 않고 보내는 쪽을 묶는다
 * (사진은 목록마다 여러 번 받는다 — 블록 파일의 5 MiB 보다 작게).
 */
export const MAX_AVATAR_BYTES = 1024 * 1024

export type AvatarFailure =
  /** 로그인 세션이 아니다 — 위임 · API 토큰. */
  | 'session_required'
  | 'empty_file'
  | 'too_large'
  /** 받는 이미지 넷이 아니다(머리 바이트로 가린다). */
  | 'unsupported_type'

export type AvatarResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: AvatarFailure }

const fail = (reason: AvatarFailure) => ({ ok: false, reason }) as const

/** 받을 바이트인가 — 아니면 그 까닭. 받으면 저장할 확장자. */
export function checkAvatarBytes(bytes: Uint8Array): { readonly ok: true; readonly extension: AvatarExtension } | { readonly ok: false; readonly reason: AvatarFailure } {
  if (bytes.byteLength === 0) return fail('empty_file')
  if (bytes.byteLength > MAX_AVATAR_BYTES) return fail('too_large')
  const mime = sniffImageMime(bytes)
  if (mime === null) return fail('unsupported_type')
  // 받는 넷의 확장자는 사진 경로의 넷과 같다(`people/avatar.ts` `AVATAR_EXTENSIONS`)
  return { ok: true, extension: extensionFor(mime) as AvatarExtension }
}

/** 옛 사진의 바이트를 지운다 — 커밋 뒤에 · 실패해도 던지지 않는다(옛 경로는 이미 열리지 않는다). 계정 지우기도 부른다. */
export async function dropAvatarBytes(userId: string, path: string | null): Promise<void> {
  const parsed = path === null ? null : parseAvatarPath(path)
  if (parsed === null || parsed.userId !== userId) return
  try {
    await fileStorage().remove(avatarStorageKey(userId, parsed.file))
  } catch (e) {
    console.error('[profile] 옛 사진을 지우지 못했다:', (e as Error).message)
  }
}

/** 사진을 올린다(처음이면 더하고 있으면 바꾼다) — 새 경로를 돌려준다. */
export async function uploadAvatar(ctx: SessionContext, input: { readonly bytes: Uint8Array }): Promise<AvatarResult<{ readonly avatarUrl: string }>> {
  if (!isLoginSession(ctx)) return fail('session_required')
  const checked = checkAvatarBytes(input.bytes)
  if (!checked.ok) return checked

  const token = randomBytes(16).toString('base64url')
  const path = avatarPath(ctx.userId, token, checked.extension)
  const parsed = parseAvatarPath(path)
  if (parsed === null) throw new Error(`사진 경로의 모양이 틀렸다: ${path}`)
  const key = avatarStorageKey(ctx.userId, parsed.file)

  await fileStorage().put(key, input.bytes)
  let previous: string | null
  try {
    const result = await withCommandTransaction(async (tx) => {
      const row = await tx.queryOne<{ avatar_url: string | null }>(`SELECT avatar_url FROM "user" WHERE id = $1 FOR NO KEY UPDATE`, [ctx.userId])
      await tx.query(`UPDATE "user" SET avatar_url = $2 WHERE id = $1`, [ctx.userId, path])
      return { ok: true, previous: row.avatar_url } as const
    })
    previous = result.previous
  } catch (e) {
    await fileStorage().remove(key).catch(() => {})
    throw e
  }
  await dropAvatarBytes(ctx.userId, previous)
  return { ok: true, value: { avatarUrl: path } }
}

/** 사진을 지운다 — 없어도 성공(글자 아바타로 돌아간다). */
export async function removeAvatar(ctx: SessionContext): Promise<AvatarResult<null>> {
  if (!isLoginSession(ctx)) return fail('session_required')
  const result = await withCommandTransaction(async (tx) => {
    const row = await tx.queryOne<{ avatar_url: string | null }>(`SELECT avatar_url FROM "user" WHERE id = $1 FOR NO KEY UPDATE`, [ctx.userId])
    if (row.avatar_url !== null) await tx.query(`UPDATE "user" SET avatar_url = NULL WHERE id = $1`, [ctx.userId])
    return { ok: true, previous: row.avatar_url } as const
  })
  await dropAvatarBytes(ctx.userId, result.previous)
  return { ok: true, value: null }
}

/** 설정의 프로필 절이 그리는 것 — 이름과 사진 경로. */
export async function readProfile(ctx: SessionContext): Promise<{ readonly name: string; readonly avatarUrl: string | null }> {
  const row = await withReadTransaction((tx) =>
    tx.queryOne<{ name: string; avatar_url: string | null }>(`SELECT name, avatar_url FROM "user" WHERE id = $1`, [ctx.userId]),
  )
  return { name: row.name, avatarUrl: row.avatar_url }
}

/**
 * 사진을 내준다 — 경로가 **지금 그 사람의 사진**일 때만 바이트(지운 사진 · 바꾼 뒤의 옛 경로 · 지운 계정은 null). 누가 묻는지는 보지 않는다:
 * 주소가 22자 토큰을 품은 자격이고(올릴 때마다 바뀐다), 그 주소는 그 사람의 프로필을 볼 수 있는 사람에게만 간다(발견 가능성 — 정본 [AC-5]).
 */
export async function readAvatarBytes(userId: string, file: string): Promise<Uint8Array | null> {
  const path = `/api/avatars/${userId}/${file}`
  const parsed = parseAvatarPath(path)
  if (parsed === null) return null
  const row = await withReadTransaction((tx) =>
    tx.queryMaybe<{ avatar_url: string | null }>(`SELECT avatar_url FROM "user" WHERE id = $1 AND deleted_at IS NULL`, [userId]),
  )
  if (row === null || row.avatar_url !== path) return null
  return fileStorage().read(avatarStorageKey(userId, parsed.file))
}
