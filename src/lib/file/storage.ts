/**
 * 스토리지 드라이버 — F-12-09
 *
 * 정본: 12-platform-ux.md F-12-09, CLAUDE.md 절대 제약 1
 *
 * ──────────────────────────────────────────────────────────────────────
 * 이 파일이 하는 일은 **자리를 만드는 것**이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 바이트를 어디에 두는지는 배포마다 다르다. `file.storage_key` 하나로 가리키고,
 * 실제 읽고 쓰는 일은 드라이버가 한다. 지금 있는 것은 로컬 디스크 드라이버 하나다.
 *
 * 드라이버는 둘이다 — 로컬 디스크(기본)와 S3 호환(`s3-storage.ts` · R2-1 · 시험 안의 가짜
 * 서버로만 돌려 봤다). 파일을 내려주는 라우트들이 그 자리에서 만든 서명 URL 로 302 한다
 * (`redirect.ts` · R2-2 — 정본 불변식: 서명 URL 은 저장하지 않는다). CLAUDE.md 절대 제약 1:
 * 자체 호스팅이 필요하면 SeaweedFS(Apache-2.0), 기본은 Cloudflare R2. **MinIO 는 금지**
 * (AGPLv3 · 2026-04 아카이브).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 키는 바깥에서 온다 — 그래서 여기서 한 번 더 막는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 키는 우리가 만들지만(`storageKeyFor`), 읽을 때는 **DB 에서 읽은 값**을 받는다.
 * 그 사이에 무엇이 끼어들었든 `..` 나 절대경로가 들어오면 저장 폴더 밖을 읽고 쓰게
 * 된다. 드라이버가 자기 경계를 스스로 지킨다 — 부르는 쪽을 믿지 않는다.
 */

import { mkdir, open, readFile, rm, writeFile, type FileHandle } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'

import { s3ConfigFromEnv, s3FileStorage } from './s3-storage.ts'
import { safeKey } from './storage-key.ts'

export type FileStorage = {
  /** 진단·로그용 이름. */
  readonly kind: string
  put(key: string, bytes: Uint8Array): Promise<void>
  /** 없으면 null — 예외로 만들지 않는다. 지워진 파일을 읽는 일은 정상 경로다. */
  read(key: string): Promise<Uint8Array | null>
  /**
   * 구간만 읽는다 — `start` 부터 `end` 까지(둘 다 들어간다 · 부분 요청 AU-1). 바이트를 우리가 흘리는 드라이버(로컬)의 것이다 — S3 는 302 라 저장소가
   * `Range` 를 받는다. 없으면 null · 파일이 짧으면 읽은 만큼이다.
   */
  readRange?(key: string, start: number, end: number): Promise<Uint8Array | null>
  remove(key: string): Promise<void>
  /** 미리 서명한 읽기 URL — S3 호환 드라이버만 있다(로컬은 없다). 저장하지 않는다(FS2). 쓰는 곳은 `redirect.ts`(R2-2). */
  signedGetUrl?(key: string, opts: { expiresSec: number; contentType?: string; contentDisposition?: string }): string
}

// 키 검사는 `storage-key.ts` 에 산다(S3 드라이버와 함께 쓰고 순환을 피한다) — 부르는 쪽을 위해 여기서도 내보낸다.
export { safeKey }

/**
 * 로컬 디스크. 개발과 단일 서버 자체 호스팅용이다.
 *
 * 여러 서버로 늘리면 이 드라이버로는 안 된다(서버마다 다른 디스크를 본다) — 그때가
 * R2 드라이버가 필요한 시점이다.
 */
export function localFileStorage(root: string): FileStorage {
  const base = resolve(root)
  const pathFor = (key: string): string | null => {
    const safe = safeKey(key)
    if (safe === null) return null
    const full = join(base, ...safe.split('/'))
    // 만든 경로를 한 번 더 확인한다 — 정규화 차이로 빠져나가는 경우를 막는 마지막 방어선.
    return full === base || full.startsWith(base + sep) ? full : null
  }

  return {
    kind: 'local',

    async put(key, bytes) {
      const full = pathFor(key)
      if (full === null) throw new Error(`저장 폴더 밖의 키입니다: ${key}`)
      await mkdir(dirname(full), { recursive: true })
      await writeFile(full, bytes)
    },

    async read(key) {
      const full = pathFor(key)
      if (full === null) return null
      try {
        return new Uint8Array(await readFile(full))
      } catch {
        return null
      }
    },

    async readRange(key, start, end) {
      const full = pathFor(key)
      if (full === null) return null
      let handle: FileHandle
      try {
        handle = await open(full, 'r')
      } catch {
        return null
      }
      try {
        const out = new Uint8Array(end - start + 1)
        let done = 0
        // 한 번에 다 주지 않을 수 있다 — 찰 때까지(또는 파일이 끝날 때까지) 이어 읽는다
        while (done < out.byteLength) {
          const { bytesRead } = await handle.read(out, done, out.byteLength - done, start + done)
          if (bytesRead === 0) break
          done += bytesRead
        }
        return out.subarray(0, done)
      } finally {
        await handle.close()
      }
    },

    async remove(key) {
      const full = pathFor(key)
      if (full === null) return
      await rm(full, { force: true })
    },
  }
}

let shared: FileStorage | null = null

/**
 * 환경 변수로 드라이버를 고른다(R2-1). `FILE_STORAGE_DRIVER` 는 `local`(기본) 또는 `s3`.
 * `s3` 인데 설정이 비면 던진다 — 조용히 로컬로 떨어지지 않는다. 모르는 값도 던진다.
 */
export function selectFileStorage(env: Record<string, string | undefined>): FileStorage {
  const driver = (env.FILE_STORAGE_DRIVER ?? '').trim() || 'local'
  if (driver === 'local') {
    return localFileStorage(env.FILE_STORAGE_DIR ?? join(process.cwd(), 'var', 'uploads'))
  }
  if (driver === 's3') return s3FileStorage(s3ConfigFromEnv(env))
  throw new Error(`FILE_STORAGE_DRIVER 는 local 또는 s3 여야 합니다: ${driver}`)
}

/**
 * 이 배포의 드라이버. 기본은 로컬 — `FILE_STORAGE_DIR` 로 폴더를 바꾼다(기본 `var/uploads`).
 * `FILE_STORAGE_DRIVER=s3` 면 S3 호환(R2 · SeaweedFS).
 *
 * 저장 폴더는 저장소에 커밋하지 않는다(`.gitignore`). 개발 데이터를 지우려면 그 폴더를
 * 지우면 되고, DB 의 `file` 행은 남아 읽을 때 404 가 된다 — 그 상태를 조용히 넘기지
 * 않으려고 `read` 가 null 을 돌려준다.
 */
export function fileStorage(): FileStorage {
  if (shared === null) shared = selectFileStorage(process.env)
  return shared
}

/** 테스트에서 드라이버를 갈아끼운다. */
export function setFileStorage(storage: FileStorage | null): void {
  shared = storage
}
