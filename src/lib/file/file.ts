/**
 * 파일 업로드 · 조회 — F-12-09 / F-09-08
 *
 * 정본: 00-canonical-data-model.md §3.10 `file` · `api_file_upload`, §3.1 [보강 API-1] ⑪, 09-api-integrations.md F-09-08
 *
 * ──────────────────────────────────────────────────────────────────────
 * 앱은 한 번에 올린다 · 공개 API 는 만들기 → 보내기 (API-7)
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-09-08 이 적은 노션의 API 는 3단계(세션 생성 → 전송 → 마감)이다. 마감이 필요한 이유는
 * multi-part 인데, 그건 20 MiB 를 넘는 파일의 이야기고 우리 상한은 5 MiB 다(`limits.ts`).
 * 그래서 앱은 요청 하나로 받고, 받은 뒤에 행을 만든다(`uploadFile`).
 *
 * 공개 API(API-7)는 노션의 모양대로 세션(`api_file_upload` — id = 이 파일의 id)을 먼저
 * 만들고 보내기에서 **같은 판정 · 같은 저장**(`uploadFileIn` — 세션 행과 한 트랜잭션)을 지난다.
 * 마감(`complete`)은 single_part 라 없다. 20 MiB 를 넘길 수 있게 되는 날(유료 플랜) multi-part
 * 가 필요해진다 — F-09-08: *"파트 업로드 자체가 재시도·재개 가능한 잡이어야 한다"*.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 스토리지에 먼저 쓰고 행은 나중에 만든다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 둘 중 하나는 실패할 수 있다. 순서를 뒤집으면 **행은 있는데 바이트가 없는** 파일이
 * 생기고, 그건 화면에서 깨진 이미지로 나타난다. 지금 순서라면 실패했을 때 남는 것은
 * **아무도 가리키지 않는 객체**뿐이고, 그건 `ref_count = 0` GC 가 쓸어간다
 * (정본 불변식 FS1 이 요구하는 그 GC 다 — 아직 없다. §7 부채).
 */

import { randomUUID } from 'node:crypto'
import { createHash } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import {
  storageKeyFor,
  storedMimeOf,
  validateUpload,
  type UploadKind,
  type UploadRejection,
} from './limits.ts'
import { fileStorage } from './storage.ts'

export type StoredFile = {
  readonly id: string
  readonly workspaceId: string
  readonly storageKey: string
  /** 브라우저가 말한 MIME — `kind='image'` 면 받는 4종 · `kind='file'`(F-1a)이면 무엇이든. 서빙은 이 값을 믿지 않는다(`serve.ts`). */
  readonly mime: string
  readonly sizeBytes: number
  readonly originalName: string | null
  readonly checksum: string
  readonly refCount: number
}

type FileRow = {
  id: string
  workspace_id: string
  storage_key: string
  mime: string
  size_bytes: string | number
  original_name: string | null
  checksum: string | null
  ref_count: number
}

function toStoredFile(row: FileRow): StoredFile {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    storageKey: row.storage_key,
    mime: row.mime,
    sizeBytes: Number(row.size_bytes),
    originalName: row.original_name,
    checksum: row.checksum ?? '',
    refCount: row.ref_count,
  }
}

export type UploadResult =
  | { readonly ok: true; readonly file: StoredFile }
  | { readonly ok: false; readonly reason: UploadRejection }

/**
 * 파일을 받아 저장한다.
 *
 * `SessionContext` 를 받는다 — 그것을 갖고 있다는 것이 "이 워크스페이스에 들어올 수
 * 있다"는 증명이다(CLAUDE.md 권한 규칙). 페이지 단위 ACL 은 W6 이라 지금은 다른 쓰기
 * 경로(페이지 생성·본문 저장)와 같은 수준이다.
 */
type UploadInput = { bytes: Uint8Array; mime: string; originalName: string | null; kind?: UploadKind }

/** 받을지와 저장할 MIME — 앱의 업로드와 공개 API 의 보내기(API-7)가 같은 판정을 쓴다. */
function prepareUpload(input: UploadInput): { readonly ok: true; readonly mime: string } | { readonly ok: false; readonly reason: UploadRejection } {
  const kind: UploadKind = input.kind ?? 'image'
  const rejection = validateUpload(
    {
      mime: input.mime,
      size: input.bytes.byteLength,
      originalName: input.originalName,
    },
    kind,
  )
  if (rejection !== null) return { ok: false, reason: rejection }
  // 저장할 MIME(정본 §3.4 [보강 F-2] ②) — 비디오 · 오디오는 가린 바이트의 것 · 파일이 말한 이미지 · 비디오 · 오디오 MIME 은 바이트로 확인한다
  const mime = storedMimeOf(kind, input.mime, input.bytes)
  if (mime === null) return { ok: false, reason: 'unsupported_type' }
  return { ok: true, mime }
}

export async function uploadFile(ctx: SessionContext, input: UploadInput): Promise<UploadResult> {
  const prepared = prepareUpload(input)
  if (!prepared.ok) return prepared
  const mime = prepared.mime

  const id = randomUUID()
  const storageKey = storageKeyFor(ctx.workspaceId, id, mime)
  // 같은 바이트인지 나중에 확인할 수 있게 남긴다(정본 §3.10 `checksum`).
  const checksum = createHash('sha256').update(input.bytes).digest('hex')

  await fileStorage().put(storageKey, input.bytes)

  const file = await withTransaction((tx) =>
    insertFileRow(tx, ctx, { id, storageKey, mime, size: input.bytes.byteLength, originalName: input.originalName, checksum }),
  )

  if (file === null) {
    // 방금 쓴 객체는 남겨두지 않는다.
    await fileStorage().remove(storageKey)
    // `SessionContext` 를 갖고 있다는 것이 이 워크스페이스에 들어올 수 있다는 증명이므로
    // 여기 오려면 업로드 도중에 워크스페이스가 사라져야 한다. 거부 사유 중 하나로
    // 둔갑시키지 않는다 — 사용자에게 "지원하지 않는 형식"이라고 말하게 된다.
    throw new Error('업로드 중 워크스페이스가 사라졌습니다')
  }

  return { ok: true, file: toStoredFile(file) }
}

/**
 * 행 하나를 넣는다 — 워크스페이스가 사라졌으면 null. 리전은 워크스페이스에서 온다(불변식 RG1: 엔드포인트를 코드에 박지 않는다).
 * 이름은 NFC 로 담는다(KE-1) — macOS 의 한글 이름은 풀어 쓴 꼴로 와서, 그대로 두면 Windows 에서 받을 때 자모가 흩어져 보인다.
 */
async function insertFileRow(
  tx: Tx,
  ctx: SessionContext,
  row: { id: string; storageKey: string; mime: string; size: number; originalName: string | null; checksum: string },
): Promise<FileRow | null> {
  const workspace = await tx.queryMaybe<{ region_id: string }>(`SELECT region_id FROM workspace WHERE id = $1`, [ctx.workspaceId])
  if (workspace === null) return null
  return tx.queryMaybe<FileRow>(
    `INSERT INTO file (id, workspace_id, region_id, storage_key, mime, size_bytes,
                       original_name, checksum, ref_count, uploaded_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, now())
     RETURNING id, workspace_id, storage_key, mime, size_bytes, original_name, checksum, ref_count`,
    [row.id, ctx.workspaceId, workspace.region_id, row.storageKey, row.mime, row.size, row.originalName?.normalize('NFC') ?? null, row.checksum, ctx.userId],
  )
}

/**
 * **부르는 쪽의 트랜잭션에서** 파일을 만든다 — 가져오기(잔여 묶음 8m-2b)가 ZIP 안의 이미지를 페이지들과 한 트랜잭션에 묶는다.
 *
 * 바이트는 부르는 쪽이 이미 가렸다(`sniffImageMime` · `validateUpload`). 순서는 `uploadFile` 과 같다 — 저장소에 먼저 쓰고 행은 나중이다.
 * 트랜잭션이 되돌려지면 행은 사라지고 **객체만 남는다** — 쓴 키를 `stored` 에 쌓으니 부르는 쪽이 `discardStoredObjects` 로 지운다.
 * `ref_count` 는 0 으로 태어난다 — 본문의 이미지 블록이 투영될 때 같은 트랜잭션에서 오른다(`save-page-body.ts`).
 */
export async function storeFileIn(
  tx: Tx,
  ctx: SessionContext,
  input: { id: string; bytes: Uint8Array; mime: string; originalName: string | null },
  stored: string[],
): Promise<StoredFile> {
  return insertStoredFileIn(tx, ctx, await putFileObject(ctx, input, stored))
}

/** 저장소에 써 둔 객체 — 행은 `insertStoredFileIn` 이 만든다. */
export type PutFile = { readonly id: string; readonly storageKey: string; readonly mime: string; readonly size: number; readonly originalName: string | null; readonly checksum: string }

/**
 * `storeFileIn` 의 앞 절반 — 바이트만 쓴다(트랜잭션 **밖에서** 부를 수 있다 · 큰 파일 여럿이 트랜잭션을 늘이지 않게 · DU-1).
 * 쓴 키는 `stored` 에 쌓는다.
 */
export async function putFileObject(
  ctx: SessionContext,
  input: { id: string; bytes: Uint8Array; mime: string; originalName: string | null },
  stored: string[],
): Promise<PutFile> {
  const storageKey = storageKeyFor(ctx.workspaceId, input.id, input.mime)
  const checksum = createHash('sha256').update(input.bytes).digest('hex')
  stored.push(storageKey)
  await fileStorage().put(storageKey, input.bytes)
  return { id: input.id, storageKey, mime: input.mime, size: input.bytes.byteLength, originalName: input.originalName, checksum }
}

/** 써 둔 객체의 행을 부르는 쪽의 트랜잭션에서 만든다. */
export async function insertStoredFileIn(tx: Tx, ctx: SessionContext, file: PutFile): Promise<StoredFile> {
  const row = await insertFileRow(tx, ctx, file)
  if (row === null) throw new Error('파일을 만드는 중 워크스페이스가 사라졌습니다')
  return toStoredFile(row)
}

/**
 * **부르는 쪽의 트랜잭션에서** 올린다 — 공개 API 의 보내기(API-7)가 세션 행과 파일 행을 한 트랜잭션에 묶는다. 판정은 `uploadFile` 과 같고
 * (`prepareUpload`) id 는 부르는 쪽이 정한다(세션 id = 파일 id · 정본 ⑪). 저장소에 먼저 쓰고 쓴 키를 `stored` 에 쌓는다 — 되돌려지면 부르는
 * 쪽이 `discardStoredObjects` 로 지운다.
 */
export async function uploadFileIn(tx: Tx, ctx: SessionContext, input: UploadInput & { id: string }, stored: string[]): Promise<UploadResult> {
  const prepared = prepareUpload(input)
  if (!prepared.ok) return prepared
  const file = await storeFileIn(tx, ctx, { id: input.id, bytes: input.bytes, mime: prepared.mime, originalName: input.originalName }, stored)
  return { ok: true, file }
}

/** 되돌려진 트랜잭션이 남긴 객체를 지운다 — 하나가 실패해도 나머지를 지운다(남는 것은 아무도 가리키지 않는 객체 · GC 의 몫이다). */
export async function discardStoredObjects(keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    try {
      await fileStorage().remove(key)
    } catch {
      // 원래의 실패를 가리지 않는다.
    }
  }
}

/**
 * 메타데이터. **워크스페이스 밖의 파일은 없는 것과 같다** — 다른 워크스페이스의 id 를
 * 찍어보는 것으로 존재 여부를 알아낼 수 없어야 한다.
 */
export async function getFile(ctx: SessionContext, fileId: string): Promise<StoredFile | null> {
  return withReadTransaction(async (tx) => {
    const row = await tx.queryMaybe<FileRow>(
      `SELECT id, workspace_id, storage_key, mime, size_bytes, original_name, checksum, ref_count
         FROM file WHERE id = $1 AND workspace_id = $2`,
      [fileId, ctx.workspaceId],
    )
    return row === null ? null : toStoredFile(row)
  })
}

/**
 * 내용까지.
 *
 * 행은 있는데 객체가 없으면 `null` 이다 — 개발 중 저장 폴더를 지웠거나, 업로드가
 * 중간에 끊긴 흔적이다. 빈 바이트를 돌려주면 화면에는 "깨진 이미지"로만 보이고
 * 원인을 알 수 없다.
 */
export async function readFile(
  ctx: SessionContext,
  fileId: string,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  const file = await getFile(ctx, fileId)
  if (file === null) return null
  const bytes = await fileStorage().read(file.storageKey)
  return bytes === null ? null : { file, bytes }
}

/**
 * 서명 주소의 파일 행(API-7 · 정본 [보강 API-1] ⑪) — **세션이 없다**: 서명이 곧 1시간짜리 권한이고 부르는 쪽이 서명을 먼저 본다. 행이 없거나 ·
 * 지운 워크스페이스의 것이면 null(404). 바이트는 읽지 않는다 — S3 드라이버면 서명 URL 로 302 한다(R2-2).
 */
export async function findSignedFile(fileId: string): Promise<StoredFile | null> {
  return withReadTransaction(async (tx) => {
    const row = await tx.queryMaybe<FileRow>(
      `SELECT f.id, f.workspace_id, f.storage_key, f.mime, f.size_bytes, f.original_name, f.checksum, f.ref_count
         FROM file f JOIN workspace w ON w.id = f.workspace_id
        WHERE f.id = $1 AND w.deleted_at IS NULL`,
      [fileId],
    )
    return row === null ? null : toStoredFile(row)
  })
}
