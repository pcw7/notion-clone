/** 제목은 한 줄 글이다 (HT-1 · 정본 [보강 HT-1]) — 줄바꿈(앞뒤 빈칸 포함)은 빈칸 하나가 되고, 캐럿은 앞에 있던 글 바로 뒤에 남는다. */
const flatten = (text: string): string => text.replace(/\s*[\r\n]\s*/g, ' ')

export function oneLine(raw: string, caret: number): { value: string; caret: number } {
  const value = flatten(raw)
  return { value, caret: Math.min(flatten(raw.slice(0, caret)).length, value.length) }
}
