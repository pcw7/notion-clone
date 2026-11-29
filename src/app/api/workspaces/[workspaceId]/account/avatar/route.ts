/**
 * 프로필 사진 — POST · DELETE `/api/workspaces/[workspaceId]/account/avatar` (AC-5 · F-14-15)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑬ [AC-5]
 *
 *   POST   multipart `file` → { ok, avatarUrl }   올리기 · 바꾸기 — 형식은 바이트가 정한다(PNG · JPEG · GIF · WEBP)
 *   DELETE                  → { ok }              지우기 — 글자 아바타로 돌아간다(없어도 성공)
 *
 *   session_required 403 · empty_file 400 · unsupported_type 415 · too_large 413(본문 길이가 넘으면 읽기 전에)
 *
 * 계정의 것이지만 이 워크스페이스의 세션으로 쓴다(이메일 · 기기와 같은 길 — `SessionContext` 가 그 사람이라는 증명이다). 사진은 모든
 * 워크스페이스에서 같다.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { MAX_AVATAR_BYTES, removeAvatar, uploadAvatar, type AvatarFailure } from '@/lib/auth/profile'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/account/avatar'>

const STATUS: Readonly<Record<AvatarFailure, number>> = {
  session_required: 403,
  empty_file: 400,
  unsupported_type: 415,
  too_large: 413,
}

const failure = (reason: AvatarFailure): Response => Response.json({ error: reason }, { status: STATUS[reason] })

/** multipart 의 머리 · 경계에 쓸 여유 — 본문 길이가 사진 상한 + 이것을 넘으면 읽지 않고 413. */
const FORM_OVERHEAD = 64 * 1024

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const length = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(length) && length > MAX_AVATAR_BYTES + FORM_OVERHEAD) return failure('too_large')

  let value: FormDataEntryValue | null
  try {
    value = (await request.formData()).get('file')
  } catch {
    return Response.json({ error: 'invalid_body' }, { status: 400 })
  }
  if (!(value instanceof File)) return Response.json({ error: 'invalid_body' }, { status: 400 })

  const result = await uploadAvatar(session.ctx, { bytes: new Uint8Array(await value.arrayBuffer()) })
  if (!result.ok) return failure(result.reason)
  return Response.json({ ok: true, avatarUrl: result.value.avatarUrl })
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const result = await removeAvatar(session.ctx)
  if (!result.ok) return failure(result.reason)
  return Response.json({ ok: true })
}
