/**
 * 저장된 바이트의 응답 — 200 전체 · 206 부분 · 416 (AU-1 · 정본 §3.4 [보강 AU-1] ③)
 *
 * 바이트를 우리가 흘리는 세 길(앱의 `/content` · 공개 화면 · 공개 API 의 서명 주소)이 이 함수 하나를 쓴다. 비디오 · 오디오가 아무 데로나 건너뛰려면
 * 브라우저가 구간을 물을 수 있어야 한다. S3 드라이버는 여기 오지 않는다 — 302 로 보내면 저장소가 `Range` 를 받는다(`redirect.ts`).
 *
 * **권한 판정이 끝난 뒤에만 부른다** — 이 함수는 누가 묻는지 모른다. 부분 요청도 전체 요청과 같은 판정을 지나고, 볼 수 없으면 여기 오기 전에 404 다
 * (416 으로 파일의 크기를 새지 않는다).
 */

import { ifRangeMatches, parseRange } from './range.ts'
import { fileStorage } from './storage.ts'

/** 내줄 파일 — `file` 행의 것. `checksum` 은 ETag 가 된다(공개 주소는 블록 id 라 가리키는 파일이 바뀔 수 있다 — 조각이 섞이지 않게). */
export type StoredBytes = { readonly storageKey: string; readonly sizeBytes: number; readonly checksum: string | null }

/**
 * 바이트 응답. `headers` 는 200 과 206 이 같다(content-type · disposition · nosniff · 캐시 …) — 여기서는 길이 · 범위 · ETag 만 더한다.
 * 객체가 없으면 null — 404 의 모양은 부르는 쪽의 것이다.
 */
export async function storedBytesResponse(file: StoredBytes, headers: Readonly<Record<string, string>>, request?: Request): Promise<Response | null> {
  const etag = file.checksum ? `"${file.checksum}"` : null
  const common = { ...headers, 'accept-ranges': 'bytes', ...(etag === null ? {} : { etag }) }
  // 범위는 GET 의 것이다(RFC 9110 §14.2 — HEAD 의 Range 는 무시한다)
  const ask = request?.method === 'GET' && ifRangeMatches(request.headers.get('if-range'), etag) ? request.headers.get('range') : null
  const range = parseRange(ask, file.sizeBytes)

  if (range.kind === 'unsatisfiable') {
    const { 'content-type': _type, 'content-disposition': _disposition, ...rest } = common as Record<string, string>
    return new Response(null, { status: 416, headers: { ...rest, 'content-range': `bytes */${file.sizeBytes}`, 'cache-control': 'no-store' } })
  }

  if (range.kind === 'partial') {
    const bytes = await readRange(file.storageKey, range.start, range.end)
    const length = range.end - range.start + 1
    // 객체가 행의 크기보다 짧으면 깨진 것이다 — 약속한 길이를 채울 수 없으니 없는 것과 같다
    if (bytes === null || bytes.byteLength !== length) return null
    return new Response(bytes as BodyInit, {
      status: 206,
      headers: { ...common, 'content-length': String(length), 'content-range': `bytes ${range.start}-${range.end}/${file.sizeBytes}` },
    })
  }

  const bytes = await fileStorage().read(file.storageKey)
  if (bytes === null) return null
  return new Response(bytes as BodyInit, { headers: { ...common, 'content-length': String(file.sizeBytes) } })
}

/** 드라이버가 구간을 읽을 줄 알면 그 구간만 · 모르면(시험의 가짜 드라이버) 읽어서 자른다. */
async function readRange(key: string, start: number, end: number): Promise<Uint8Array | null> {
  const storage = fileStorage()
  if (storage.readRange !== undefined) return storage.readRange(key, start, end)
  return (await storage.read(key))?.subarray(start, end + 1) ?? null
}
