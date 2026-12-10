# web/vendor

설치할 때 npm 이 필요 없도록 브라우저 라이브러리의 빌드된 파일과 글꼴을 그대로 둔다. `npm run vendor` 가 `node_modules` 에서 자바스크립트 다섯을 다시 만든다(`rough.js` 는 mermaid 가 쓰는 roughjs 를 그대로 옮긴다). 본고딕은 구글 폰트 저장소(GitHub `google/fonts` 의 `ofl/notosanskr/NotoSansKR[wght].ttf`, 판 2.004, 만든 원본은 `notofonts/noto-cjk` 커밋 `523d033`)의 가변 글꼴을 fonttools `pyftsubset --flavor=woff2 --layout-features='*'` 로 줄였다. 남긴 글자는 명조와 같은 기본 범위에 한글 11,172자 전부(U+AC00-D7A3)다. 명조는 공식 배포본(GitHub `notofonts/noto-cjk` 릴리스 `Serif2.003` 의 `13_NotoSerifKR.zip`, `SubsetOTF/KR`)의 Regular·SemiBold 를 fonttools `pyftsubset --flavor=woff2 --layout-features='*'` 로 줄였다. 남긴 글자는 U+0020-007E, U+00A0-00FF, U+2000-206F, U+2190-21FF, U+2460-27BF, U+3000-303F, U+3131-318E, U+FF01-FF5E, U+20A9 와 KS X 1001 한글 2,350자(EUC-KR 0xB0A1-0xC8FE)다.

| 파일 | 출처 | 판 | 라이선스 |
|---|---|---|---|
| `elk.js` | `elkjs/lib/elk.bundled.js` | 0.12.0 | EPL-2.0 (`elk.LICENSE.md`) |
| `mermaid.js` | `mermaid/dist/mermaid.min.js` | 12.1.0 | MIT (`mermaid.LICENSE`) |
| `markdown-it.js` | `markdown-it/dist/browser/markdown-it.umd.min.js` | 15.0.3 | MIT (`markdown-it.LICENSE`) |
| `purify.js` | `dompurify/dist/purify.min.js` | 3.4.17 | MPL-2.0 또는 Apache-2.0 (`purify.LICENSE`) |
| `NotoSansKR.woff2` | `google/fonts` 의 `NotoSansKR[wght].ttf` 를 줄임(화면 글씨, 판서 머리줄의 한글) | 2.004 | SIL OFL 1.1 (`noto-sans-kr.LICENSE`) |
| `NotoSerifKR-Regular.woff2`·`NotoSerifKR-SemiBold.woff2` | `noto-cjk` 의 `NotoSerifKR-Regular.otf`·`-SemiBold.otf` 를 줄임(판서 글씨) | Serif 2.003 | SIL OFL 1.1 (`noto-serif-kr.LICENSE`) |
| `rough.js` | `roughjs/bundled/rough.js`(판서의 선·도형, 흔들림은 끄고 씀) | 4.6.6 | MIT (`rough.LICENSE`) |
