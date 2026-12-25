/**
 * ZIP 의 폴더 → 페이지 나무 — 잔여 묶음 8m-2a (순수)
 *
 *   ① `X.md` + 폴더 `X` — 폴더 안의 페이지는 X 의 자식 · 깊어도 · 처음 나온 순서
 *   ② md 가 없는 폴더는 폴더만의 페이지(계층이 평평해지지 않는다) · 나중에 그 md 가 오면 그 마디에 붙는다
 *   ③ 이름은 대소문자 · NFC 를 무시하고 맞춘다 · 같은 열쇠의 둘째 파일은 적는다 · 페이지가 아닌 파일은 자산으로 모은다(8m-2b)
 *   ④ 제목 — 노션의 id 접미(32자)를 뗀다 · 우리 겹침 접미(8자)는 떼지 않는다
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { titleFromFileName, titleFromStem } from './kinds.ts'
import { buildZipTree, countNodes, type TreeNode } from './zip-tree.ts'

const e = (path: string) => ({ path, bytes: new Uint8Array() })
const shape = (nodes: readonly TreeNode[]): unknown[] =>
  nodes.map((n) => (n.children.length > 0 ? [n.name, n.file?.path ?? null, shape(n.children)] : [n.name, n.file?.path ?? null]))

test('★ ① X.md + 폴더 X — 자식 · 깊이 · 순서', () => {
  const tree = buildZipTree([e('회의록.md'), e('회의록/둘째.md'), e('회의록/첫째.md'), e('회의록/첫째/손자.txt'), e('다른.md')])
  assert.deepEqual(shape(tree.roots), [
    ['회의록', '회의록.md', [['둘째', '회의록/둘째.md'], ['첫째', '회의록/첫째.md', [['손자', '회의록/첫째/손자.txt']]]]],
    ['다른', '다른.md'],
  ])
  assert.equal(countNodes(tree.roots), 5)
})

test('★ ② md 가 없는 폴더는 폴더만의 페이지 · 나중에 온 md 가 그 마디에 붙는다', () => {
  const tree = buildZipTree([e('자료/안.md'), e('나중/자식.md'), e('나중.md')])
  assert.deepEqual(shape(tree.roots), [
    ['자료', null, [['안', '자료/안.md']]],
    ['나중', '나중.md', [['자식', '나중/자식.md']]],
  ])
})

test('③ 대소문자 · NFC 를 무시 · 둘째 파일은 적는다 · 페이지가 아닌 파일은 자산', () => {
  const nfd = '한'.normalize('NFD')
  // 찾는 쪽의 이름이 저장된 쪽과 다르게 쓰였을 때도(대문자 폴더 · 뒤에 온 NFD) 같은 마디다
  const tree = buildZipTree([e('Notes.md'), e('NOTES/child.md'), e('한.md'), e(`${nfd}.txt`), e('그림.png'), e('묶음.zip')])
  assert.deepEqual(shape(tree.roots), [['Notes', 'Notes.md', [['child', 'NOTES/child.md']]], ['한', '한.md']])
  assert.deepEqual(tree.ignored, [{ path: `${nfd}.txt`, reason: 'duplicate' }])
  assert.deepEqual(
    tree.assets.map((a) => a.path),
    ['그림.png', '묶음.zip'],
  )
})

/** CSV 마디까지 — [이름, 페이지 파일 또는 표 파일, 자식]. */
const full = (nodes: readonly TreeNode[]): unknown[] =>
  nodes.map((n) => [n.name, n.csv !== null ? `db:${n.csv.path}` : (n.file?.path ?? null), ...(n.children.length > 0 ? [full(n.children)] : [])])

test('★ ⑤ CSV 는 데이터베이스(ZC-1) — 폴더의 주인 · 행 폴더 안의 하위 · 폴더 없는 CSV · CSV 만 든 ZIP', () => {
  const tree = buildZipTree([e('p.md'), e('p/표.csv'), e('p/표/행.md'), e('p/표/행/하위.md'), e('p/표/행/속표.csv'), e('혼자.tsv')])
  assert.deepEqual(full(tree.roots), [
    ['p', 'p.md', [['표', 'db:p/표.csv', [['행', 'p/표/행.md', [['하위', 'p/표/행/하위.md'], ['속표', 'db:p/표/행/속표.csv']]]]]]],
    ['혼자', 'db:혼자.tsv'],
  ])
  assert.equal(countNodes(buildZipTree([e('a.csv')]).roots), 1)
})

test('★ ⑥ 노션의 _all 짝 — `<32hex>_all` 일 때만 · 있으면 그것 · 폴더는 _all 을 뗀 이름', () => {
  const id = '0123456789abcdef0123456789abcdef'
  const tree = buildZipTree([e(`일 ${id}.csv`), e(`일 ${id}_all.csv`), e(`일 ${id}/행.md`), e('주소.csv'), e('주소_all.csv')])
  assert.deepEqual(full(tree.roots), [
    [`일 ${id}`, `db:일 ${id}_all.csv`, [['행', `일 ${id}/행.md`]]],
    ['주소', 'db:주소.csv'],
    ['주소_all', 'db:주소_all.csv'],
  ])
  assert.deepEqual(tree.ignored, [{ path: `일 ${id}.csv`, reason: 'duplicate' }])
  // `_all` 이 홀로 있어도 폴더는 `_all` 을 뗀 이름의 것이다
  assert.deepEqual(full(buildZipTree([e(`홀 ${id}_all.csv`), e(`홀 ${id}/행.md`)]).roots), [[`홀 ${id}`, `db:홀 ${id}_all.csv`, [['행', `홀 ${id}/행.md`]]]])
})

test('★ ⑦ X.md + X.csv — 폴더는 페이지의 것이고 데이터베이스는 폴더 없이 옆에 선다 · 같은 열쇠의 둘째 표는 겹침', () => {
  const tree = buildZipTree([e('X.csv'), e('X.md'), e('X/자식.md'), e('X.tsv')])
  assert.deepEqual(full(tree.roots), [
    ['X', 'db:X.csv'],
    ['X', 'X.md', [['자식', 'X/자식.md']]],
  ])
  assert.deepEqual(tree.ignored, [{ path: 'X.tsv', reason: 'duplicate' }])
})

test('④ 제목 — 노션의 id 접미(32자)를 뗀다 · 8자 접미는 떼지 않는다 · 풀어 쓴 한글은 모아 쓴다(KE-1)', () => {
  assert.equal(titleFromStem('회의록 0123456789abcdef0123456789ABCDEF'), '회의록')
  assert.equal(titleFromStem('report deadbeef'), 'report deadbeef')
  assert.equal(titleFromFileName('폴더/회의록 0123456789abcdef0123456789abcdef.md'), '회의록')
  assert.equal(titleFromFileName('.md'), '가져온 페이지')
  assert.equal(titleFromStem(' '), '가져온 페이지')
  assert.equal(titleFromFileName(`자료/${'맥 회의록'.normalize('NFD')}.md`), '맥 회의록')
  assert.equal(titleFromStem('폴더'.normalize('NFD')), '폴더')
})
