// PDF 블록 — 저장 모양 · 높이 · 검증 (PD-1 · 정본 §3.4 [보강 PD-1] ③)
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { textRun } from '../contracts/rich-text.ts'
import { DEFAULT_PDF_HEIGHT, MAX_PDF_HEIGHT, MIN_PDF_HEIGHT, clampPdfHeight, pdfFrameHeight, readPdfHeight, readPdfSource, validatePdfProperties, withPdfHeight } from './pdf-block.ts'

const FILE = '11111111-1111-4111-8111-111111111111'

describe('높이 — 임베드와 같은 범위 · 같은 검증', () => {
  test('범위 안의 정수만 읽는다 · 아니면 null', () => {
    assert.equal(readPdfHeight({ height: 700 }), 700)
    assert.equal(readPdfHeight({ height: MIN_PDF_HEIGHT }), MIN_PDF_HEIGHT)
    assert.equal(readPdfHeight({ height: MAX_PDF_HEIGHT }), MAX_PDF_HEIGHT)
    for (const bad of [119, 1601, 300.5, '400', null, NaN]) assert.equal(readPdfHeight({ height: bad }), null, String(bad))
    assert.equal(readPdfHeight({}), null)
    assert.equal(readPdfHeight(undefined), null)
  })

  test('쓰기는 범위 안의 정수로 맞추고 모르는 키는 남긴다', () => {
    assert.deepEqual(withPdfHeight({ caption: [], x: 1 }, 99999), { caption: [], x: 1, height: MAX_PDF_HEIGHT })
    assert.equal(clampPdfHeight(10), MIN_PDF_HEIGHT)
    assert.equal(clampPdfHeight(333.4), 333)
  })

  test('★ 기본은 600px · 화면이 낮으면 화면 높이의 70% · 저장한 값이 앞선다', () => {
    assert.equal(DEFAULT_PDF_HEIGHT, 600)
    assert.equal(pdfFrameHeight({}, 2000), 600)
    assert.equal(pdfFrameHeight({}, 800), 560)
    assert.equal(pdfFrameHeight({}, 100), MIN_PDF_HEIGHT, '너무 낮아도 120 아래로는 내리지 않는다')
    assert.equal(pdfFrameHeight({ height: 900 }, 800), 900)
  })
})

describe('Y.Doc 계약의 검증', () => {
  test('출처 · 캡션 · 높이', () => {
    assert.deepEqual(validatePdfProperties({}, 'p'), [])
    assert.deepEqual(validatePdfProperties({ source: { type: 'file', file_id: FILE }, caption: [textRun('c')], height: 640 }, 'p'), [])
    assert.deepEqual(validatePdfProperties({ source: { type: 'external', url: 'https://example.com/a.pdf' } }, 'p'), [])
    assert.ok(validatePdfProperties({ source: { type: 'external', url: 'javascript:alert(1)' } }, 'p').length > 0)
    assert.ok(validatePdfProperties({ height: 50 }, 'p').some((issue) => issue.path === 'p.height'))
    assert.ok(validatePdfProperties({ height: 1.5 }, 'p').some((issue) => issue.path === 'p.height'))
    assert.ok(validatePdfProperties({ caption: [null] }, 'p').length > 0)
  })

  test('출처는 이미지 · 파일과 같은 모양', () => {
    assert.deepEqual(readPdfSource({ source: { type: 'file', file_id: FILE } }), { kind: 'file', fileId: FILE })
    assert.deepEqual(readPdfSource({ source: { type: 'external', url: 'https://x.test/a.pdf' } }), { kind: 'external', url: 'https://x.test/a.pdf' })
    assert.equal(readPdfSource({}), null)
  })
})
