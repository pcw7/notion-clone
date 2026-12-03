/**
 * /api/workspaces/[workspaceId]/ai/chat/attachments — AI 채팅에 붙이는 파일 (FI-1 · F-10-16 범위 A)
 *
 *   POST — `multipart/form-data` 의 `file`(파일 업로드 라우트와 같은 필드 이름) 하나를 올린다 → 201 `{ ok, attachment: { id, name, format, bytes,
 *          chars, truncated } }` — 보내지 않은 초안이다(다음 턴의 `attachments` 에 id 를 싣는다). 올릴 때 **한 번 읽는다**(공급자를 부르지 않는다 ·
 *          응답을 쓰지 않는다). 거부는 `{ ok: false, error }`:
 *            400 `invalid_body`(파일이 없다) · `empty_file`(0바이트)
 *            403 `forbidden`(게스트 · API 토큰 · 위임 — AI 를 쓸 수 없다)
 *            409 `too_many_files`(보내지 않은 초안 스물)
 *            413 `too_large`(20 MiB 초과) · `image_too_large`(그림 2.5 MiB 초과 · FI-3)
 *            415 `unsupported_type` · `legacy_office`(.doc · .xls · .ppt) · `content_mismatch`(내용이 확장자와 다르다) · `svg_image`(SVG · FI-3) ·
 *                `animated_image`(움직이는 그림 · FI-3)
 *            422 `encrypted` · `corrupt` · `empty`(읽을 글이 없다) · `too_large_unzipped`(풀면 64 MiB 초과) · `no_text_layer`(글 층이 없는 PDF —
 *                스캔 · FI-2) · `timeout`(PDF 읽기가 15초를 넘었다 · FI-2)
 *            503 `vision_unavailable`(그림을 읽는 모델 `AI_VISION_MODEL` 이 없다 — 그림은 받지 않는다 · FI-3)
 *   POST — `application/json` 의 `{ from: { pageId, fileId }, sessionId? }` 는 **페이지에 있는 파일**을 붙인다(FI-4) — 그 사람이 지금 볼 수 있는
 *          살아 있는 페이지가 지금 가리키는 파일이어야 하고(아니면 404 `not_found` · 저장소를 읽지 않는다) 그 뒤는 올리기와 같다(같은 거부 · 같은
 *          초안 · 출처를 적는다). 같은 파일이 초안 · `sessionId` 의 대화에 이미 있으면 409 `already_attached`.
 *   GET  — `?sessionId=` 그 대화의 파일(그 사람의 대화가 아니면 404) · 없으면 그 사람의 보내지 않은 초안(하루 안) → `{ ok, attachments }`
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 FI-0] · [FI-1] · [FI-2] · [FI-3] · [FI-4]. 판정 · 질의는 `lib/ai/chat-files.ts` ·
 * `lib/ai/chat-page-files.ts`.
 */

import { addChatFile, listChatFiles, type ChatFileUploadFailure } from '@/lib/ai/chat-files'
import { addChatFileFromPage } from '@/lib/ai/chat-page-files'
import { CHAT_FILE_MAX_BYTES } from '@/lib/ai/chat-shared'
import { readAiConfig } from '@/lib/ai/config'
import { requireWorkspaceSession } from '@/lib/auth/route-session'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/chat/attachments'>

const STATUS: Readonly<Record<ChatFileUploadFailure, number>> = {
  forbidden: 403,
  empty_file: 400,
  too_large: 413,
  too_many_files: 409,
  unsupported_type: 415,
  legacy_office: 415,
  content_mismatch: 415,
  encrypted: 422,
  corrupt: 422,
  empty: 422,
  too_large_unzipped: 422,
  no_text_layer: 422,
  timeout: 422,
  vision_unavailable: 503,
  svg_image: 415,
  image_too_large: 413,
  animated_image: 415,
  not_found: 404,
  already_attached: 409,
}

const refuse = (error: string, status: number) => Response.json({ ok: false, error }, { status })

/** 페이지의 파일(FI-4) — `{ from: { pageId, fileId }, sessionId? }`. 모양이 아니면 400 `invalid_body`. */
async function attachFromPage(request: Request, ctx: Parameters<typeof addChatFileFromPage>[0]): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { from?: { pageId?: unknown; fileId?: unknown } | null; sessionId?: unknown } | null
  const pageId = body?.from?.pageId
  const fileId = body?.from?.fileId
  const sessionId = body?.sessionId ?? null
  if (typeof pageId !== 'string' || typeof fileId !== 'string' || (sessionId !== null && typeof sessionId !== 'string')) return refuse('invalid_body', 400)
  const result = await addChatFileFromPage(ctx, { pageId, fileId, sessionId }, { visionModel: readAiConfig()?.visionModel ?? null })
  if (!result.ok) return refuse(result.reason, STATUS[result.reason])
  return Response.json({ ok: true, attachment: result.value }, { status: 201 })
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if ((request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return attachFromPage(request, session.ctx)
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return refuse('invalid_body', 400)
  }
  const value = form.get('file')
  if (!(value instanceof File)) return refuse('invalid_body', 400)
  // 바이트를 읽기 전에 크기부터(20 MiB) — 넘으면 읽지 않는다
  if (value.size > CHAT_FILE_MAX_BYTES) return refuse('too_large', 413)
  // 그림을 읽는 모델(FI-3) — 없으면 그림은 받지 않는다(닫힌 쪽)
  const result = await addChatFile(
    session.ctx,
    { name: value.name, bytes: new Uint8Array(await value.arrayBuffer()) },
    { visionModel: readAiConfig()?.visionModel ?? null },
  )
  if (!result.ok) return refuse(result.reason, STATUS[result.reason])
  return Response.json({ ok: true, attachment: result.value }, { status: 201 })
}

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const sessionId = new URL(request.url).searchParams.get('sessionId')
  const list = await listChatFiles(session.ctx, sessionId === null || sessionId === '' ? null : sessionId)
  return list === null ? refuse('not_found', 404) : Response.json({ ok: true, attachments: list })
}
