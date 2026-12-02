import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PDF 파서(FI-2 · `src/lib/ai/pdf-text.ts`) — 서버 번들에 싣지 않고 Node 가 node_modules 에서 그대로 읽는다. unpdf 는 묶은 pdf.js 를
  // 자기 이름으로 늦게 부르고(`import("unpdf/pdfjs")`) 패키지 imports(`#pdfjs-decoders`)를 쓴다 — 번들러를 거치지 않으면 단위 시험과 같은 길이다.
  serverExternalPackages: ["unpdf"],
};

export default nextConfig;
