// PDF — 바이트 가리기 · 서빙의 네 경우 · 서명 주소의 덮어쓰기 (PD-1 · 정본 §3.4 [보강 PD-1] ②)
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { buildPdf } from '../testing/pdf-fixtures.ts'
import { PDF_MIME, isPdfDeclared, isPdfMime, sniffPdf, storedMimeOf, validateUpload, OCTET_STREAM } from './limits.ts'
import { PDF_FRAME_ANCESTORS, fileOverrides, fileResponseHeaders, servesInline, wantsPdfView } from './serve.ts'

const PDF = buildPdf([['한 쪽']])
const HTML = new TextEncoder().encode('<!doctype html><script>alert(1)</script>')

describe('① 바이트 가리기 — %PDF-', () => {
  test('★ 머리가 %PDF- 면 PDF · HTML 은 아니다', () => {
    assert.equal(sniffPdf(PDF), true)
    assert.equal(sniffPdf(HTML), false)
    assert.equal(sniffPdf(new TextEncoder().encode('%PDF')), false, '다섯 바이트가 안 된다')
    assert.equal(sniffPdf(new Uint8Array()), false)
  })

  test('kind=pdf — 가린 바이트의 것 · 가짜는 null(415) · 말한 MIME 은 거르는 데만', () => {
    assert.equal(storedMimeOf('pdf', 'application/pdf', PDF), PDF_MIME)
    assert.equal(storedMimeOf('pdf', '', PDF), PDF_MIME, '빈 MIME 은 바이트에 맡긴다')
    assert.equal(storedMimeOf('pdf', 'application/x-pdf', PDF), PDF_MIME, '다른 이름도 저장은 application/pdf')
    assert.equal(storedMimeOf('pdf', 'application/pdf', HTML), null, '★ HTML 을 PDF 라고 속여도 거절')
    assert.equal(validateUpload({ mime: 'application/pdf', size: 10, originalName: 'a.pdf' }, 'pdf'), null)
    assert.equal(validateUpload({ mime: '', size: 10, originalName: 'a.pdf' }, 'pdf'), null)
    assert.equal(validateUpload({ mime: 'text/html', size: 10, originalName: 'a.pdf' }, 'pdf'), 'unsupported_type')
    assert.equal(validateUpload({ mime: 'application/pdf', size: 0, originalName: null }, 'pdf'), 'empty_file')
  })

  test('kind=file 이 PDF 라고 말해도 바이트로 확인한다 — 아니면 octet-stream', () => {
    assert.equal(storedMimeOf('file', 'application/pdf', PDF), PDF_MIME)
    assert.equal(storedMimeOf('file', 'application/pdf', HTML), OCTET_STREAM)
    assert.equal(storedMimeOf('file', 'application/x-pdf', HTML), OCTET_STREAM)
    assert.equal(storedMimeOf('file', 'text/plain', HTML), 'text/plain', '다른 MIME 은 전과 같다')
  })

  test('이름 판정', () => {
    assert.equal(isPdfMime('application/pdf'), true)
    assert.equal(isPdfMime('application/x-pdf'), false)
    assert.equal(isPdfDeclared('Application/PDF; x=1'), true)
    assert.equal(isPdfDeclared('application/x-pdf'), true)
    assert.equal(isPdfDeclared('text/html'), false)
  })
})

describe('② 서빙의 네 경우 — 청할 때만 펼친다', () => {
  const pdf = { mime: PDF_MIME, originalName: '보고서 "최종".pdf' }

  test('★ 질의가 없으면 전과 같다 — octet-stream + attachment + nosniff, CSP 없음', () => {
    const h = fileResponseHeaders(pdf)
    assert.equal(h['content-type'], 'application/octet-stream')
    assert.ok(h['content-disposition'].startsWith('attachment;'))
    assert.equal(h['x-content-type-options'], 'nosniff')
    assert.equal(h['content-security-policy'], undefined)
    assert.equal(servesInline(PDF_MIME), false, 'inline 목록은 그대로다')
  })

  test('★ ?view=pdf + MIME 이 PDF — application/pdf + inline + filename* + nosniff + frame-ancestors', () => {
    const h = fileResponseHeaders(pdf, false, true)
    assert.equal(h['content-type'], 'application/pdf')
    assert.ok(h['content-disposition'].startsWith('inline; filename='), h['content-disposition'])
    assert.ok(h['content-disposition'].includes("filename*=UTF-8''"))
    assert.equal(h['x-content-type-options'], 'nosniff')
    assert.equal(h['content-security-policy'], PDF_FRAME_ANCESTORS)
    assert.equal(PDF_FRAME_ANCESTORS, "frame-ancestors 'self'")
  })

  test('★ 다른 MIME 에 ?view=pdf — 없는 것과 같다(octet-stream + attachment)', () => {
    for (const mime of ['text/html', 'application/octet-stream', 'image/svg+xml', 'application/x-pdf']) {
      const h = fileResponseHeaders({ mime, originalName: 'x.pdf' }, false, true)
      assert.equal(h['content-type'], 'application/octet-stream', mime)
      assert.ok(h['content-disposition'].startsWith('attachment;'), mime)
      assert.equal(h['content-security-policy'], undefined, mime)
    }
  })

  test('?download=1 은 ?view=pdf 보다 앞선다 — 늘 내려받기', () => {
    const h = fileResponseHeaders(pdf, true, true)
    assert.equal(h['content-type'], 'application/octet-stream')
    assert.ok(h['content-disposition'].startsWith('attachment;'))
  })

  test('이미지 · 비디오 · 오디오는 ?view=pdf 와 상관없이 전과 같다', () => {
    assert.deepEqual(fileResponseHeaders({ mime: 'image/png', originalName: 'a.png' }, false, true), fileResponseHeaders({ mime: 'image/png', originalName: 'a.png' }))
  })

  test('R2 의 302 덮어쓰기도 같은 값을 낸다', () => {
    const h = fileResponseHeaders(pdf, false, true)
    assert.deepEqual(fileOverrides(pdf, false, true), { contentType: h['content-type'], contentDisposition: h['content-disposition'] })
    assert.deepEqual(fileOverrides(pdf), { contentType: 'application/octet-stream', contentDisposition: fileResponseHeaders(pdf)['content-disposition'] })
  })

  test('wantsPdfView — view=pdf 일 때만', () => {
    const at = (path: string) => new Request(`http://localhost${path}`)
    assert.equal(wantsPdfView(at('/x?view=pdf')), true)
    assert.equal(wantsPdfView(at('/x?view=PDF')), false)
    assert.equal(wantsPdfView(at('/x?view=')), false)
    assert.equal(wantsPdfView(at('/x')), false)
    assert.equal(wantsPdfView(undefined), false)
  })
})
