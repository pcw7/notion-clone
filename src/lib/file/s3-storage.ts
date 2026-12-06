/**
 * S3 호환 스토리지 드라이버(Cloudflare R2 · SeaweedFS) — F-09-08 · F-12-09 · 정본 [보강 R2-1]
 *
 * 경로 꼴(path-style): `<endpoint>/<bucket>/<key>`. R2 · SeaweedFS 둘 다 받는다.
 * 서명은 `s3-sign.ts`(SigV4 · `node:crypto`) — AWS SDK 를 쓰지 않는다.
 *
 * 규칙(부르는 쪽 규칙 그대로):
 *  - 시간 제한은 30초, **재시도는 하지 않는다.**
 *  - `read` 의 404 는 null, 그 밖의 실패는 던진다. `remove` 의 404 는 성공(멱등).
 *  - 키는 `safeKey` 를 지난 것만 — 아니면 `put` 은 던지고 `read` 는 null · `remove` 는 조용히 넘긴다(로컬과 같다).
 *  - 서명 URL 은 저장하지 않는다(FS2) — `signedGetUrl` 은 부를 때마다 만든다.
 *  - 비밀(`secretAccessKey`)은 오류 메시지 · 로그에 싣지 않는다.
 */

import { EMPTY_SHA256, presignGet, sha256Hex, signRequest, uriEncode } from './s3-sign.ts'
import type { FileStorage } from './storage.ts'
import { safeKey } from './storage-key.ts'

export type S3Config = {
  endpoint: string
  bucket: string
  region: string
  accessKeyId: string
  secretAccessKey: string
}

const REQUEST_TIMEOUT_MS = 30_000

/** 환경 변수에서 설정을 만든다. 하나라도 비면 어느 것이 비었는지 적어 던진다(조용히 로컬로 떨어지지 않는다). */
export function s3ConfigFromEnv(env: Record<string, string | undefined>): S3Config {
  const get = (name: string): string => (env[name] ?? '').trim()
  const names = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const
  const missing = names.filter((n) => get(n) === '')
  if (missing.length > 0) {
    throw new Error(`FILE_STORAGE_DRIVER=s3 인데 비어 있는 설정이 있습니다: ${missing.join(', ')}`)
  }
  const endpoint = get('S3_ENDPOINT').replace(/\/+$/, '')
  try {
    const u = new URL(endpoint)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('protocol')
  } catch {
    throw new Error('S3_ENDPOINT 가 올바른 http(s) 주소가 아닙니다')
  }
  return {
    endpoint,
    bucket: get('S3_BUCKET'),
    region: get('S3_REGION'),
    accessKeyId: get('S3_ACCESS_KEY_ID'),
    secretAccessKey: get('S3_SECRET_ACCESS_KEY'),
  }
}

export type SignedGetOptions = {
  expiresSec: number
  contentType?: string
  contentDisposition?: string
}

export type S3FileStorage = FileStorage & {
  signedGetUrl(key: string, opts: SignedGetOptions): string
}

export function s3FileStorage(config: S3Config, deps: { fetch?: typeof fetch; now?: () => Date } = {}): S3FileStorage {
  const doFetch = deps.fetch ?? fetch
  const now = deps.now ?? (() => new Date())
  const base = new URL(config.endpoint)
  const prefix = base.pathname.replace(/\/+$/, '')

  const pathFor = (key: string): string => `${prefix}/${config.bucket}/${key}`
  const creds = {
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region,
  }

  async function send(method: 'PUT' | 'GET' | 'DELETE', key: string, body?: Uint8Array): Promise<Response> {
    const path = pathFor(key)
    const payloadHash = body ? sha256Hex(body) : EMPTY_SHA256
    const extra: Record<string, string> = body ? { 'content-type': 'application/octet-stream' } : {}
    const signed = signRequest({ ...creds, method, host: base.host, path, headers: extra, payloadHash, date: now() })
    const url = `${base.protocol}//${base.host}${uriEncode(path, true)}`
    return doFetch(url, {
      method,
      headers: signed.headers,
      body: body ? (body as unknown as BodyInit) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  }

  function fail(op: string, res: Response): Error {
    return new Error(`S3 ${op} 실패: HTTP ${res.status}`)
  }

  return {
    kind: 's3',

    async put(key, bytes) {
      const safe = safeKey(key)
      if (safe === null) throw new Error(`저장소 밖의 키입니다: ${key}`)
      const res = await send('PUT', safe, bytes)
      await res.body?.cancel()
      if (!res.ok) throw fail('put', res)
    },

    async read(key) {
      const safe = safeKey(key)
      if (safe === null) return null
      const res = await send('GET', safe)
      if (res.status === 404) {
        await res.body?.cancel()
        return null
      }
      if (!res.ok) {
        await res.body?.cancel()
        throw fail('read', res)
      }
      return new Uint8Array(await res.arrayBuffer())
    },

    async remove(key) {
      const safe = safeKey(key)
      if (safe === null) return
      const res = await send('DELETE', safe)
      await res.body?.cancel()
      // S3 는 없는 키의 DELETE 도 204 로 답하지만, 404 를 주는 구현도 있다 — 둘 다 성공(멱등).
      if (!res.ok && res.status !== 404) throw fail('remove', res)
    },

    signedGetUrl(key, opts) {
      const safe = safeKey(key)
      if (safe === null) throw new Error(`저장소 밖의 키입니다: ${key}`)
      const query: Record<string, string> = {}
      if (opts.contentType) query['response-content-type'] = opts.contentType
      if (opts.contentDisposition) query['response-content-disposition'] = opts.contentDisposition
      const path = pathFor(safe)
      const { queryString } = presignGet({ ...creds, host: base.host, path, expiresSec: opts.expiresSec, query, date: now() })
      return `${base.protocol}//${base.host}${uriEncode(path, true)}?${queryString}`
    },
  }
}
