/** 만료된 공개 링크의 안내 — 공개 화면과 복제 화면이 같은 것을 보인다. */
export function PublicExpired() {
  return (
    <main className="pub-page" data-testid="public-expired">
      <h1 className="pub-title">만료된 링크입니다</h1>
      <p className="pub-note">이 페이지의 공개 링크가 만료되었습니다. 페이지를 공유한 사람에게 새 링크를 요청하세요.</p>
    </main>
  )
}
