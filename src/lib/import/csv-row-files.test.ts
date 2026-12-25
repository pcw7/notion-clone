/**
 * 데이터베이스 폴더의 Markdown 을 CSV 의 행에 맞춘다 — ZC-1 (순수)
 *
 *   ① 제목으로 맞춘다 — 공백 · `'` 막기 · 제목 없음 · 짝 없는 파일은 뒤에 더한 행
 *   ② 제목이 같은 행 셋을 속성 줄로 가른다 · 그래도 같으면 차례대로
 *   ③ 속성 줄 떼기 — 우리 꼴(굵은 이름) · 노션 꼴 · 여러 줄 값 · 값이 다르면 남긴다 · 첫 문단만
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { toPlainText } from '../contracts/rich-text.ts'
import { pairRowFiles, type RowFile } from './csv-row-files.ts'
import { markdownToDoc } from './markdown.ts'

const COLUMNS = ['이름', '상태', '수', '메모']
const file = (source: string): RowFile => {
  const parsed = markdownToDoc(source)
  return { title: parsed.title ?? '', doc: parsed.doc }
}
const lines = (body: ReturnType<typeof pairRowFiles>['rows'][number]['body']) => body.map((b) => toPlainText(b.title))

test('★ ① 제목 — 공백 · 막은 수식 · 제목 없음 · 짝 없는 파일은 맨 뒤의 행(본문은 통째로)', () => {
  const paired = pairRowFiles(
    COLUMNS,
    [['  가   나 ', '', '', ''], ["'=SUM(1)", '', '', ''], ['', '', '', '']],
    [file('# 제목 없음\n\n빈 제목의 본문'), file('# =SUM(1)\n\n식'), file('# 가 나\n\n본문'), file('# 없는 행\n\n상태: 새것\n\n통째')],
  )
  assert.deepEqual(paired.rows.map((r) => [r.cells[0], r.file, lines(r.body)]), [
    ['  가   나 ', 2, ['본문']],
    ['=SUM(1)', 1, ['식']],
    ['', 0, ['빈 제목의 본문']],
    ['없는 행', 3, ['상태: 새것', '통째']],
  ])
  assert.equal(paired.added, 1)
})

test('★ ② 같은 제목 셋 — 속성 줄이 가장 많이 맞는 행 · 그래도 같으면 차례대로', () => {
  const rows = [['같다', '할 일', '1', ''], ['같다', '완료', '2', ''], ['같다', '', '', ''], ['같다', '', '', '']]
  const paired = pairRowFiles(COLUMNS, rows, [
    file('# 같다\n\n**상태**: 완료\\\n**수**: 2\n\n둘째의 본문'),
    file('# 같다\n\n값 없는 첫 파일'),
    file('# 같다\n\n**상태**: 할 일\\\n**수**: 1\n\n첫째의 본문'),
    file('# 같다\n\n값 없는 둘째 파일'),
  ])
  assert.deepEqual(paired.rows.map((r) => [r.file, lines(r.body)]), [
    [2, ['첫째의 본문']],
    [0, ['둘째의 본문']],
    [1, ['값 없는 첫 파일']],
    [3, ['값 없는 둘째 파일']],
  ])
})

test('★ ③ 속성 줄 — 우리 꼴 · 노션 꼴 · 여러 줄 값 · 막은 값은 파일의 글', () => {
  const rows = [['행', '완료', '1234', '첫 줄\n둘째: 줄\n메모: 셋째']]
  const ours = pairRowFiles(COLUMNS, rows, [file('# 행\n\n**상태**: 완료\\\n**수**: 1234\\\n**메모**: 첫 줄\\\n둘째: 줄\\\n메모: 셋째\n\n본문')])
  assert.deepEqual(lines(ours.rows[0]!.body), ['본문'])
  // 노션 — 굵지 않은 `이름: 값` 줄
  const notion = pairRowFiles(COLUMNS, [['행', '완료', '1,234', '']], [file('# 행\n\n상태: 완료\n수: 1,234\n\n본문')])
  assert.deepEqual(lines(notion.rows[0]!.body), ['본문'])
  // `'` 로 막힌 칸 — 파일의 글을 칸에 쓴다
  const guarded = pairRowFiles(COLUMNS, [['행', "'-보류", '', '']], [file('# 행\n\n**상태**: -보류')])
  assert.equal(guarded.rows[0]!.cells[1], '-보류')
  assert.deepEqual(guarded.rows[0]!.body, [])
})

test('★ ④ 값이 다르면 그 줄은 남긴다 · 첫 문단만 본다', () => {
  const paired = pairRowFiles(
    COLUMNS,
    [['행', '완료', '3', '']],
    [file('# 행\n\n**상태**: 완료\\\n**수**: 4\\\n**메모**: 칸은 비었다\\\n그냥 줄\n\n상태: 완료')],
  )
  assert.deepEqual(lines(paired.rows[0]!.body), ['수: 4\n메모: 칸은 비었다\n그냥 줄', '상태: 완료'])
  // 첫 블록이 문단이 아니면 건드리지 않는다
  const heading = pairRowFiles(COLUMNS, [['행', '완료', '', '']], [file('# 행\n\n## 소제목\n\n상태: 완료')])
  assert.deepEqual(lines(heading.rows[0]!.body), ['소제목', '상태: 완료'])
})

test('⑤ 제목의 이스케이프를 푼다', () => {
})
