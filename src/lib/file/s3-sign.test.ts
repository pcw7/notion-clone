/**
 * SigV4 서명 — AWS 문서의 시험 벡터와 바이트 단위로 같아야 한다 (R2-1)
 *
 * 출처: S3 API Reference "Signature Calculations for the Authorization Header"(GET Object ·
 * Range 예)와 "Authenticating Requests: Using Query Parameters"(미리 서명한 GET 예).
 * 자격증명은 문서의 예시값(AKIAIOSFODNN7EXAMPLE)이다.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { EMPTY_SHA256, presignGet, sha256Hex, signRequest, uriEncode } from './s3-sign.ts'

const creds = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
}
const date = new Date(Date.UTC(2013, 4, 24, 0, 0, 0))

describe('SigV4 — 문서 벡터', () => {
  test('머리글 서명: GET Object (Range)', () => {
    const r = signRequest({
      ...creds,
      method: 'GET',
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test.txt',
      headers: { Range: 'bytes=0-9' },
      payloadHash: EMPTY_SHA256,
      date,
    })
    assert.equal(r.signature, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
    assert.equal(
      r.headers.authorization,
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    )
  })

  test('쿼리 서명: 미리 서명한 GET', () => {
    const r = presignGet({
      ...creds,
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test.txt',
      expiresSec: 86400,
      date,
    })
    assert.equal(r.signature, 'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404')
    assert.equal(
      r.queryString,
      'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    )
  })
})

describe('SigV4 — 조각', () => {
  test('빈 몸의 sha256', () => {
    assert.equal(sha256Hex(''), EMPTY_SHA256)
  })

  test('키 인코딩: 한글 · 공백 · + · 괄호는 인코딩하고 / 는 그대로', () => {
    assert.equal(uriEncode('ws/한글 a+b(1).png', true), 'ws/%ED%95%9C%EA%B8%80%20a%2Bb%281%29.png')
    assert.equal(uriEncode('a/b', false), 'a%2Fb')
    assert.equal(uriEncode('A-z_0.9~', true), 'A-z_0.9~')
  })

  test('만료는 1~604800초만', () => {
    const base = { ...creds, host: 'h', path: '/k', date }
    assert.throws(() => presignGet({ ...base, expiresSec: 0 }))
    assert.throws(() => presignGet({ ...base, expiresSec: 604801 }))
    presignGet({ ...base, expiresSec: 604800 })
  })

  test('덮어쓰기 쿼리는 정렬되어 서명에 들어간다', () => {
    const r = presignGet({
      ...creds,
      host: 'h',
      path: '/b/k',
      expiresSec: 60,
      query: { 'response-content-type': 'image/png', 'response-content-disposition': 'attachment; filename="a b.png"' },
      date,
    })
    assert.match(r.queryString, /response-content-disposition=attachment%3B%20filename%3D%22a%20b\.png%22/)
    assert.ok(r.queryString.indexOf('X-Amz-Signature=') > r.queryString.indexOf('response-content-type='))
  })
})
