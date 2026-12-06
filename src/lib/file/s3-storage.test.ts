/**
 * S3 호환 드라이버 + 고르기 — F-09-08 (R2-1) · DB 없음
 *
 * 시험 안의 가짜 S3 서버(node `http`)에 붙인다. 가짜 서버는 받은 요청의 서명을
 * **`s3-sign.ts` 를 쓰지 않고** 다시 계산해 맞춰 본다(작은 독립 구현) — 같은 모듈끼리의
 * 맞장구를 피한다. 진짜 R2 · S3 로는 요청하지 않는다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { s3ConfigFromEnv, s3FileStorage, type S3Config } from './s3-storage.ts'
import { selectFileStorage } from './storage.ts'

const SECRET = 'test-secret-key-0123456789'
const KEY_ID = 'TESTKEYID'
const BUCKET = 'bkt'

type Seen = { method: string; rawPath: string; headers: IncomingMessage['headers']; bodySha: string; sigOk: boolean }

const objects = new Map<string, Buffer>()
const seen: Seen[] = []
let server: Server
let config: S3Config

const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')
const hm = (k: Buffer | string, d: string): Buffer => createHmac('sha256', k).update(d).digest()

/** 독립 구현 — 받은 요청에서 서명을 다시 계산한다. */
function verifySignature(req: IncomingMessage, rawPath: string, rawQuery: string): boolean {
  const auth = String(req.headers.authorization ?? '')
  const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(auth)
  if (!m || m[1] !== KEY_ID) return false
  const [, , day, region, signedHeaders, signature] = m
  const canonicalHeaders = signedHeaders
    .split(';')
    .map((h) => `${h}:${String(req.headers[h] ?? '').trim()}\n`)
    .join('')
  const canonical = [req.method, rawPath, rawQuery, canonicalHeaders, signedHeaders, String(req.headers['x-amz-content-sha256'])].join('\n')
  const sts = ['AWS4-HMAC-SHA256', String(req.headers['x-amz-date']), `${day}/${region}/s3/aws4_request`, sha(canonical)].join('\n')
  const key = hm(hm(hm(hm('AWS4' + SECRET, day), region), 's3'), 'aws4_request')
  return hm(key, sts).toString('hex') === signature
}

before(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const [rawPath, rawQuery = ''] = (req.url ?? '').split('?')
      const sigOk = verifySignature(req, rawPath, rawQuery)
      seen.push({ method: req.method ?? '', rawPath, headers: req.headers, bodySha: sha(body), sigOk })
      if (!sigOk) {
        res.writeHead(403).end()
        return
      }
      const key = decodeURIComponent(rawPath)
      if (key.includes('boom')) {
        res.writeHead(500).end()
        return
      }
      if (req.method === 'PUT') {
        objects.set(key, body)
        res.writeHead(200).end()
      } else if (req.method === 'GET') {
        const o = objects.get(key)
        if (!o) res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>')
        else res.writeHead(200).end(o)
      } else if (req.method === 'DELETE') {
        // 실제 S3 처럼 없는 키도 204. 404 를 주는 구현은 별도 시험에서 흉내 낸다.
        objects.delete(key)
        res.writeHead(key.includes('gone404') ? 404 : 204).end()
      } else res.writeHead(405).end()
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  config = { endpoint: `http://127.0.0.1:${port}`, bucket: BUCKET, region: 'auto', accessKeyId: KEY_ID, secretAccessKey: SECRET }
})

after(() => {
  server.close()
  server.closeAllConnections()
})

describe('S3 드라이버 — 왕복', () => {
  test('put → read 는 바이트가 같다(한글 · 공백 · + 키 · 서명 통과)', async () => {
    const s = s3FileStorage(config)
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 7])
    const key = 'ws/한글 파일+1.png'
    await s.put(key, bytes)
    assert.deepEqual(await s.read(key), bytes)

    const put = seen.find((x) => x.method === 'PUT')!
    assert.equal(put.sigOk, true)
    assert.equal(put.rawPath, '/bkt/ws/%ED%95%9C%EA%B8%80%20%ED%8C%8C%EC%9D%BC%2B1.png')
    assert.equal(put.headers['x-amz-content-sha256'], put.bodySha)
    assert.equal(put.headers['content-type'], 'application/octet-stream')
    assert.match(String(put.headers.authorization), /^AWS4-HMAC-SHA256 Credential=TESTKEYID\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/)
    assert.ok(!JSON.stringify(put.headers).includes(SECRET))
  })

  test('몸이 다르면 x-amz-content-sha256 도 다르다', async () => {
    const s = s3FileStorage(config)
    await s.put('ws/a.bin', new Uint8Array([1]))
    await s.put('ws/b.bin', new Uint8Array([2, 2]))
    const puts = seen.filter((x) => x.method === 'PUT' && /ws\/[ab]\.bin$/.test(x.rawPath))
    assert.equal(puts.length, 2)
    assert.notEqual(puts[0].headers['x-amz-content-sha256'], puts[1].headers['x-amz-content-sha256'])
    for (const p of puts) assert.equal(p.headers['x-amz-content-sha256'], p.bodySha)
  })

  test('없는 키 read → null', async () => {
    assert.equal(await s3FileStorage(config).read('ws/없음.png'), null)
  })

  test('remove 는 두 번 해도 둘 다 성공 · 지운 뒤 read 는 null', async () => {
    const s = s3FileStorage(config)
    await s.put('ws/del.png', new Uint8Array([9]))
    await s.remove('ws/del.png')
    await s.remove('ws/del.png')
    assert.equal(await s.read('ws/del.png'), null)
  })

  test('remove 의 404 도 성공이다(404 를 주는 구현)', async () => {
    await s3FileStorage(config).remove('ws/gone404.png')
  })

  test('서버 500 → read · put · remove 가 던진다(null 이 아니다)', async () => {
    const s = s3FileStorage(config)
    await assert.rejects(s.read('ws/boom.png'), /HTTP 500/)
    await assert.rejects(s.put('ws/boom.png', new Uint8Array([1])), /HTTP 500/)
    await assert.rejects(s.remove('ws/boom.png'), /HTTP 500/)
  })

  test('잘못된 비밀 → 403 으로 던진다', async () => {
    const s = s3FileStorage({ ...config, secretAccessKey: 'wrong' })
    await assert.rejects(s.read('ws/x.png'), /HTTP 403/)
  })

  test('안전하지 않은 키: put 은 던지고 read 는 null · remove 는 조용하다 — 서버로 가지 않는다', async () => {
    const s = s3FileStorage(config)
    const before = seen.length
    await assert.rejects(s.put('../x', new Uint8Array([1])))
    assert.equal(await s.read('/abs'), null)
    await s.remove('a/../b')
    assert.equal(seen.length, before)
  })
})

describe('S3 드라이버 — 미리 서명한 URL', () => {
  test('쿼리 꼴 · 만료 · 덮어쓰기 · 저장하지 않는다(부를 때마다 만든다)', () => {
    let t = Date.UTC(2026, 11, 6, 0, 0, 0)
    const s = s3FileStorage(config, { now: () => new Date(t) })
    const u1 = new URL(s.signedGetUrl('ws/한글 a.png', { expiresSec: 300, contentType: 'image/png', contentDisposition: 'inline' }))
    assert.equal(u1.origin, config.endpoint)
    assert.equal(u1.pathname, '/bkt/ws/%ED%95%9C%EA%B8%80%20a.png')
    assert.equal(u1.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256')
    assert.equal(u1.searchParams.get('X-Amz-Expires'), '300')
    assert.equal(u1.searchParams.get('X-Amz-Date'), '20261206T000000Z')
    assert.equal(u1.searchParams.get('X-Amz-SignedHeaders'), 'host')
    assert.equal(u1.searchParams.get('X-Amz-Credential'), 'TESTKEYID/20261206/auto/s3/aws4_request')
    assert.equal(u1.searchParams.get('response-content-type'), 'image/png')
    assert.equal(u1.searchParams.get('response-content-disposition'), 'inline')
    assert.match(u1.searchParams.get('X-Amz-Signature') ?? '', /^[0-9a-f]{64}$/)
    t += 1000
    const u2 = new URL(s.signedGetUrl('ws/한글 a.png', { expiresSec: 300 }))
    assert.notEqual(u1.searchParams.get('X-Amz-Signature'), u2.searchParams.get('X-Amz-Signature'))
    assert.equal(u2.searchParams.get('response-content-type'), null)
    assert.ok(!u1.href.includes(SECRET))
  })

  test('가짜 서버가 미리 서명한 URL 의 서명을 독립 계산으로 받아들인다 — 키 인코딩 포함', () => {
    const s = s3FileStorage(config, { now: () => new Date(Date.UTC(2026, 11, 6)) })
    const u = new URL(s.signedGetUrl('ws/a b+c.png', { expiresSec: 60, contentDisposition: 'attachment; filename="x"' }))
    const sig = u.searchParams.get('X-Amz-Signature')!
    const q = [...u.searchParams.entries()]
      .filter(([k]) => k !== 'X-Amz-Signature')
      .map(([k, v]) => [enc(k), enc(v)])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([k, v]) => `${k}=${v}`)
      .join('&')
    const canonical = ['GET', u.pathname, q, `host:${u.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n')
    const sts = ['AWS4-HMAC-SHA256', '20261206T000000Z', '20261206/auto/s3/aws4_request', sha(canonical)].join('\n')
    const key = hm(hm(hm(hm('AWS4' + SECRET, '20261206'), 'auto'), 's3'), 'aws4_request')
    assert.equal(hm(key, sts).toString('hex'), sig)
    assert.equal(u.pathname, '/bkt/ws/a%20b%2Bc.png')
  })

  test('만료 범위 밖이면 던진다', () => {
    const s = s3FileStorage(config)
    assert.throws(() => s.signedGetUrl('ws/a.png', { expiresSec: 604801 }))
    assert.throws(() => s.signedGetUrl('../a.png', { expiresSec: 60 }))
  })
})

function enc(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

describe('고르기', () => {
  const full = {
    FILE_STORAGE_DRIVER: 's3',
    S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com/',
    S3_BUCKET: 'b',
    S3_REGION: 'auto',
    S3_ACCESS_KEY_ID: 'id',
    S3_SECRET_ACCESS_KEY: 'sec',
  }

  test('기본(비어 있음)은 로컬이다', () => {
    assert.equal(selectFileStorage({}).kind, 'local')
    assert.equal(selectFileStorage({ FILE_STORAGE_DRIVER: 'local' }).kind, 'local')
  })

  test('s3 인데 하나라도 비면 어느 것인지 적어 던진다 — 로컬로 떨어지지 않는다', () => {
    for (const name of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
      const env = { ...full, [name]: '  ' }
      assert.throws(() => selectFileStorage(env), new RegExp(name))
    }
    assert.throws(() => selectFileStorage({ FILE_STORAGE_DRIVER: 's3' }), /S3_ENDPOINT/)
  })

  test('오류 메시지에 비밀이 없다', () => {
    try {
      selectFileStorage({ ...full, S3_BUCKET: '' })
      assert.fail()
    } catch (e) {
      assert.ok(!(e as Error).message.includes(full.S3_SECRET_ACCESS_KEY))
    }
  })

  test('s3 가 갖춰지면 s3 드라이버 · 끝 슬래시는 떼고 · 모르는 드라이버는 던진다', () => {
    assert.equal(selectFileStorage(full).kind, 's3')
    assert.equal(s3ConfigFromEnv(full).endpoint, 'https://acct.r2.cloudflarestorage.com')
    assert.throws(() => selectFileStorage({ FILE_STORAGE_DRIVER: 'minio' }), /local 또는 s3/)
    assert.throws(() => s3ConfigFromEnv({ ...full, S3_ENDPOINT: 'ftp://x' }), /S3_ENDPOINT/)
  })
})
