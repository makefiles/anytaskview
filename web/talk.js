// 판서: explain 도구가 보낸 한 장(lib/scene.js evalExplain)을 그린다.
// LLM 은 글과 틀(layout)만 보내고 자리·색·크기는 모두 여기서 정한다. 틀은 칸 가로 한 줄(row, 기본)·비교표(compare)·
// 전후(before-after)·가운데와 가지(hub)·시간 순서(timeline)·2×2(matrix)이고, 칸마다 색 하나(강조색은 강조·고른 안·정리 전용)다.
// 선·도형은 roughjs(전역 rough, /vendor/rough.js)로 그리되 흔들림(roughness·bowing)을 꺼 반듯하게(48 단위: 손글씨·손그림 느낌이
// 읽기 어렵다는 사용자 의견), 글씨는 명조 Noto Serif KR(49 단위, 50 단위에 화면만 본고딕으로 바꾸고 판서는 명조로 둠). 겉모양은 다이어그램 디자인 스킬의 기본 모양(회색 종이·흰 칸·명조 제목·
// 고정폭 머리줄·강조색 하나)을 따르되, 한눈에 읽히도록 글자 크기·굵은 테두리·칸마다 색은 판서 것을 지킨다(48 단위 사용자 결정).
// 글 폭을 재므로 svg 가 보일 때(display 가 none 이 아닐 때), 글꼴을 받은 뒤에 불러야 한다(fontReady)
export const TALK_W = 1280, TALK_H = 800;
// 제목과 칸 글은 묶어 둔 명조(없는 글자는 컴퓨터의 명조), 머리줄·번호는 다이어그램 디자인 스킬처럼 고정폭(한글은 화면 글꼴로 넘어감)
const FONT = '"Noto Serif KR", "Noto Serif CJK KR", AppleMyungjo, "Nanum Myeongjo", Batang, serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", "Noto Sans KR", monospace';
// 아래 글자 크기들은 손글씨(나눔손글씨 펜)에 맞춘 값이다. 지금 글꼴들은 같은 크기에서 글자가 커 한 번에 줄인다
const SCALE = 0.8;
export const fontReady = () => Promise.all([...[500, 700].map((w) => document.fonts.load(`${w} 28px "Noto Serif KR"`, "가A")), document.fonts.load('500 28px "Noto Sans KR"', "가")]).catch(() => {});

// 색 두 벌(다이어그램 디자인 스킬의 기본 색): 밝은 테마는 회색 종이에 흰 칸, 어두운 테마는 짙은 남색 종이에 조금 밝은 칸.
// board: 판 바탕, card: 칸 바탕(색 칠한 꼬리표·머리표 위 글자에도 씀), red: 강조색 하나(강조 글·표시·고른 안·정리·가운데 타원), core: 그 강조색을 옅게 깐
// 초점 바탕, hl·hlOp: 형광펜 색과 진하기(어두운 테마는 강조 글과 겹쳐도 읽히게 어두운 올리브), memo·memoInk: 메모 칸 바탕과 글씨, soft: 머리줄, pal: 칸마다 색(파랑·초록·겨자·보라, 흰 칸 위 대비 5 이상)
const LIGHT = { ink: "#2d3142", red: "#bf4520", mut: "#4f5d75", soft: "#5a6580", hl: "#bf4520", hlOp: 0.18, memo: "#ececec", memoInk: "#2d3142", frame: "#bfc0c0", bulb: "#b8915a",
  board: "#f5f5f5", card: "#ffffff", core: "#bf452017", pal: ["#2e5aa8", "#2f7a55", "#9a6212", "#6b4a9e"] };
const DARK = { ink: "#f5f5f5", red: "#f08a59", mut: "#bfc0c0", soft: "#949eb2", hl: "#544610", hlOp: 0.75, memo: "#393e53", memoInk: "#f5f5f5", frame: "#535766", bulb: "#d3ad7a",
  board: "#2d3142", card: "#393e53", core: "#f08a5926", pal: ["#739fdf", "#6fc39a", "#e0b062", "#a98fe0"] };
const M = 46;
const NS = "http://www.w3.org/2000/svg";
const line = (l) => (typeof l === "string" ? { t: l } : l);
const pad2 = (n) => String(n).padStart(2, "0");

// 장 하나를 svg 에 그린다. rec = {key, task, t, ord, page}, dark: 어두운 테마의 색으로
export function drawTalk(svg, rec, dark = false) {
  const B = rec.page;
  const C = dark ? DARK : LIGHT, PALETTE = C.pal;
  const rc = rough.svg(svg, { options: { roughness: 0, bowing: 0, disableMultiStroke: true, disableMultiStrokeFill: true } });
  const root = document.createElementNS(NS, "g"), back = document.createElementNS(NS, "g"), front = document.createElementNS(NS, "g");
  root.setAttribute("class", "tk");
  root.append(back, front);
  svg.replaceChildren(root);
  let curBack = back, curFront = front; // 칸 안 내용은 칸마다 따로 묶어 그린 뒤 가운데로 옮긴다

  const opt = (color, width, extra = {}) => ({ stroke: color, strokeWidth: width, ...extra });
  // 아이콘 속은 빗금 대신 옅은 같은 색으로 칠한다
  const tint = (color) => ({ fill: color + "33", fillStyle: "solid" });
  const put = (node, layer = "front") => ((layer === "back" ? curBack : curFront).append(node), node);
  const group = () => document.createElementNS(NS, "g");

  function text(x, y, s, { size = 28, bold = false, color = C.ink, anchor = "start", font = FONT, weight, spacing } = {}) {
    const e = document.createElementNS(NS, "text");
    e.setAttribute("x", x); e.setAttribute("y", y);
    e.setAttribute("font-size", size * SCALE);
    e.setAttribute("font-family", font);
    e.setAttribute("font-weight", weight || (bold ? 700 : 500));
    if (spacing) e.setAttribute("letter-spacing", spacing);
    e.setAttribute("fill", color);
    e.setAttribute("text-anchor", anchor);
    e.textContent = s;
    return put(e);
  }
  const width = (s, size, bold) => { const e = text(-9999, -9999, s, { size, bold }); const w = e.getComputedTextLength(); e.remove(); return w; };
  // 띄어쓰기 단위로 채우고, 한 낱말이 칸보다 길면 글자 단위로 자른다
  function wrap(s, size, max, bold) {
    const out = [];
    let cur = "";
    for (const word of String(s).split(" ")) {
      const next = cur ? cur + " " + word : word;
      if (width(next, size, bold) <= max) { cur = next; continue; }
      if (cur) out.push(cur);
      cur = word;
      while (cur.length > 1 && width(cur, size, bold) > max) {
        let n = cur.length - 1;
        while (n > 1 && width(cur.slice(0, n), size, bold) > max) n--;
        out.push(cur.slice(0, n));
        cur = cur.slice(n);
      }
    }
    if (cur) out.push(cur);
    return out;
  }
  const rr = (x, y, w, h, r) => {
    r = Math.min(r, w / 2, h / 2);
    return `M${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} H${x + r} Q${x},${y + h} ${x},${y + h - r} V${y + r} Q${x},${y} ${x + r},${y} Z`;
  };
  function badge(cx, cy, r, label, color) {
    const s = /^\d$/.test(label) ? "0" + label : label, w = Math.max(r * 2.4, width(s, r * 1.4, true) + 18);
    put(rc.path(rr(cx - w / 2, cy - r * 0.85, w, r * 1.7, 5), opt(color, 2, { fill: color, fillStyle: "solid" })));
    text(cx, cy + r * 0.45, s, { size: r * 1.4, bold: true, color: C.card, anchor: "middle", font: MONO });
  }
  function arrowHead(x, y, ang, color) {
    const h = 16;
    put(rc.linearPath([[x - h * Math.cos(ang - 0.5), y - h * Math.sin(ang - 0.5)], [x, y], [x - h * Math.cos(ang + 0.5), y - h * Math.sin(ang + 0.5)]], opt(color, 3)));
  }
  function arrow(x1, y1, x2, y2, color = C.ink, dash = false, stroke = 3) {
    put(rc.line(x1, y1, x2, y2, opt(color, stroke, dash ? { strokeLineDash: [9, 9] } : {})));
    arrowHead(x2, y2, Math.atan2(y2 - y1, x2 - x1), color);
  }

  // 아이콘. 이름은 그림 도구(draw)의 아이콘 이름에 check·cross·bulb·chat 을 더했다.
  // 따로 그림이 없는 이름은 같은 갈래의 그림을 빌려 쓴다
  const ICONS = {
    user(cx, cy, s, c) {
      put(rc.circle(cx, cy - s * 0.2, s * 0.38, opt(c, 2.6, tint(c))));
      put(rc.path(`M${cx - s * 0.38},${cy + s * 0.42} Q${cx - s * 0.36},${cy + s * 0.02} ${cx},${cy + s * 0.02} Q${cx + s * 0.36},${cy + s * 0.02} ${cx + s * 0.38},${cy + s * 0.42} Z`, opt(c, 2.6, tint(c))));
    },
    users(cx, cy, s, c) { ICONS.user(cx - s * 0.2, cy + s * 0.04, s * 0.8, c); ICONS.user(cx + s * 0.24, cy - s * 0.04, s * 0.8, c); },
    server(cx, cy, s, c) {
      for (const k of [-1, 0, 1]) {
        const y = cy + k * s * 0.3 - s * 0.13;
        put(rc.rectangle(cx - s * 0.42, y, s * 0.84, s * 0.26, opt(c, 2.4, tint(c))));
        put(rc.line(cx + s * 0.18, y + s * 0.13, cx + s * 0.3, y + s * 0.13, opt(C.ink, 2.4)));
      }
    },
    monitor(cx, cy, s, c) {
      put(rc.rectangle(cx - s * 0.48, cy - s * 0.36, s * 0.96, s * 0.6, opt(c, 2.6, tint(c))));
      put(rc.line(cx, cy + s * 0.24, cx, cy + s * 0.4, opt(c, 2.6)));
      put(rc.line(cx - s * 0.22, cy + s * 0.42, cx + s * 0.22, cy + s * 0.42, opt(c, 2.6)));
    },
    phone(cx, cy, s, c) {
      put(rc.path(rr(cx - s * 0.26, cy - s * 0.45, s * 0.52, s * 0.9, s * 0.08), opt(c, 2.6, tint(c))));
      put(rc.line(cx - s * 0.06, cy + s * 0.34, cx + s * 0.06, cy + s * 0.34, opt(C.ink, 2.6)));
    },
    terminal(cx, cy, s, c) {
      put(rc.rectangle(cx - s * 0.48, cy - s * 0.36, s * 0.96, s * 0.72, opt(c, 2.6, tint(c))));
      put(rc.linearPath([[cx - s * 0.3, cy - s * 0.12], [cx - s * 0.12, cy], [cx - s * 0.3, cy + s * 0.12]], opt(C.ink, 2.6)));
      put(rc.line(cx - s * 0.04, cy + s * 0.16, cx + s * 0.26, cy + s * 0.16, opt(C.ink, 2.6)));
    },
    code(cx, cy, s, c) {
      put(rc.linearPath([[cx - s * 0.16, cy - s * 0.3], [cx - s * 0.46, cy], [cx - s * 0.16, cy + s * 0.3]], opt(c, 3.4)));
      put(rc.linearPath([[cx + s * 0.16, cy - s * 0.3], [cx + s * 0.46, cy], [cx + s * 0.16, cy + s * 0.3]], opt(c, 3.4)));
      put(rc.line(cx + s * 0.08, cy - s * 0.38, cx - s * 0.08, cy + s * 0.38, opt(C.ink, 2.6)));
    },
    chat(cx, cy, s, c) {
      put(rc.ellipse(cx, cy - s * 0.06, s, s * 0.66, opt(c, 2.6, tint(c))));
      put(rc.linearPath([[cx - s * 0.24, cy + s * 0.22], [cx - s * 0.36, cy + s * 0.44], [cx - s * 0.04, cy + s * 0.27]], opt(c, 2.6)));
      for (const k of [-1, 0, 1]) put(rc.circle(cx + k * s * 0.2, cy - s * 0.06, s * 0.08, opt(C.ink, 2, { fill: C.ink, fillStyle: "solid" })));
    },
    mail(cx, cy, s, c) {
      put(rc.rectangle(cx - s * 0.48, cy - s * 0.32, s * 0.96, s * 0.64, opt(c, 2.6, tint(c))));
      put(rc.linearPath([[cx - s * 0.48, cy - s * 0.32], [cx, cy + s * 0.06], [cx + s * 0.48, cy - s * 0.32]], opt(C.ink, 2.4)));
    },
    folder(cx, cy, s, c) {
      put(rc.polygon([[cx - s * 0.5, cy - s * 0.22], [cx - s * 0.5, cy - s * 0.4], [cx - s * 0.14, cy - s * 0.4], [cx - s * 0.04, cy - s * 0.22], [cx + s * 0.5, cy - s * 0.22], [cx + s * 0.5, cy + s * 0.36], [cx - s * 0.5, cy + s * 0.36]], opt(c, 2.6, tint(c))));
    },
    file(cx, cy, s, c) {
      put(rc.polygon([[cx - s * 0.34, cy - s * 0.46], [cx + s * 0.14, cy - s * 0.46], [cx + s * 0.34, cy - s * 0.26], [cx + s * 0.34, cy + s * 0.46], [cx - s * 0.34, cy + s * 0.46]], opt(c, 2.6, tint(c))));
      for (const k of [-0.08, 0.08, 0.24]) put(rc.line(cx - s * 0.2, cy + k * s, cx + s * 0.2, cy + k * s, opt(C.ink, 2)));
    },
    db(cx, cy, s, c) {
      put(rc.path(`M${cx - s * 0.4},${cy - s * 0.3} V${cy + s * 0.3} A${s * 0.4},${s * 0.13} 0 0 0 ${cx + s * 0.4},${cy + s * 0.3} V${cy - s * 0.3}`, opt(c, 2.6, tint(c))));
      put(rc.ellipse(cx, cy - s * 0.3, s * 0.8, s * 0.26, opt(c, 2.6)));
    },
    cloud(cx, cy, s, c) {
      put(rc.path(`M${cx - s * 0.36},${cy + s * 0.24} Q${cx - s * 0.56},${cy + s * 0.2} ${cx - s * 0.48},${cy} Q${cx - s * 0.5},${cy - s * 0.24} ${cx - s * 0.2},${cy - s * 0.2} Q${cx - s * 0.06},${cy - s * 0.46} ${cx + s * 0.2},${cy - s * 0.26} Q${cx + s * 0.5},${cy - s * 0.24} ${cx + s * 0.44},${cy + s * 0.04} Q${cx + s * 0.56},${cy + s * 0.24} ${cx + s * 0.34},${cy + s * 0.24} Z`, opt(c, 2.6, tint(c))));
    },
    net(cx, cy, s, c) {
      const pts = [[cx, cy - s * 0.34], [cx - s * 0.38, cy + s * 0.26], [cx + s * 0.38, cy + s * 0.26]];
      put(rc.polygon(pts, opt(C.ink, 2.2)));
      for (const [x, y] of pts) put(rc.circle(x, y, s * 0.26, opt(c, 2.4, tint(c))));
    },
    lock(cx, cy, s, c) {
      put(rc.path(`M${cx - s * 0.22},${cy - s * 0.06} V${cy - s * 0.22} Q${cx - s * 0.22},${cy - s * 0.46} ${cx},${cy - s * 0.46} Q${cx + s * 0.22},${cy - s * 0.46} ${cx + s * 0.22},${cy - s * 0.22} V${cy - s * 0.06}`, opt(C.ink, 3)));
      put(rc.rectangle(cx - s * 0.34, cy - s * 0.06, s * 0.68, s * 0.5, opt(c, 2.6, tint(c))));
    },
    key(cx, cy, s, c) {
      put(rc.circle(cx - s * 0.24, cy, s * 0.36, opt(c, 2.6, tint(c))));
      put(rc.linearPath([[cx - s * 0.06, cy], [cx + s * 0.46, cy], [cx + s * 0.46, cy + s * 0.16]], opt(C.ink, 2.8)));
      put(rc.line(cx + s * 0.3, cy, cx + s * 0.3, cy + s * 0.14, opt(C.ink, 2.8)));
    },
    gear(cx, cy, s, c) {
      for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; put(rc.line(cx + Math.cos(a) * s * 0.3, cy + Math.sin(a) * s * 0.3, cx + Math.cos(a) * s * 0.46, cy + Math.sin(a) * s * 0.46, opt(C.ink, 4))); }
      put(rc.circle(cx, cy, s * 0.66, opt(c, 2.6, tint(c))));
      put(rc.circle(cx, cy, s * 0.2, opt(C.ink, 2.4)));
    },
    chart(cx, cy, s, c) {
      put(rc.linearPath([[cx - s * 0.46, cy - s * 0.44], [cx - s * 0.46, cy + s * 0.4], [cx + s * 0.46, cy + s * 0.4]], opt(C.ink, 2.6)));
      [[-0.28, 0.3], [0.02, 0.56], [0.3, 0.42]].forEach(([dx, h]) => put(rc.rectangle(cx + dx * s - s * 0.1, cy + s * 0.4 - h * s, s * 0.2, h * s, opt(c, 2.4, tint(c)))));
    },
    clock(cx, cy, s, c) {
      put(rc.circle(cx, cy, s * 0.86, opt(c, 2.6, tint(c))));
      put(rc.linearPath([[cx, cy - s * 0.26], [cx, cy], [cx + s * 0.2, cy + s * 0.1]], opt(C.ink, 3)));
    },
    search(cx, cy, s, c) {
      put(rc.circle(cx - s * 0.1, cy - s * 0.1, s * 0.56, opt(c, 2.6, tint(c))));
      put(rc.line(cx + s * 0.1, cy + s * 0.1, cx + s * 0.42, cy + s * 0.42, opt(C.ink, 4.4)));
    },
    bug(cx, cy, s, c) {
      put(rc.ellipse(cx, cy + s * 0.06, s * 0.46, s * 0.66, opt(c, 2.6, tint(c))));
      put(rc.circle(cx, cy - s * 0.32, s * 0.24, opt(C.ink, 2.4)));
      for (const k of [-0.1, 0.08, 0.26]) { put(rc.line(cx - s * 0.22, cy + k * s, cx - s * 0.44, cy + k * s - s * 0.06, opt(C.ink, 2.2))); put(rc.line(cx + s * 0.22, cy + k * s, cx + s * 0.44, cy + k * s - s * 0.06, opt(C.ink, 2.2))); }
    },
    test(cx, cy, s, c) {
      put(rc.polygon([[cx - s * 0.12, cy - s * 0.44], [cx + s * 0.12, cy - s * 0.44], [cx + s * 0.12, cy - s * 0.1], [cx + s * 0.38, cy + s * 0.4], [cx - s * 0.38, cy + s * 0.4], [cx - s * 0.12, cy - s * 0.1]], opt(c, 2.6, tint(c))));
    },
    pkg(cx, cy, s, c) {
      put(rc.rectangle(cx - s * 0.42, cy - s * 0.3, s * 0.84, s * 0.66, opt(c, 2.6, tint(c))));
      put(rc.line(cx - s * 0.42, cy - s * 0.06, cx + s * 0.42, cy - s * 0.06, opt(C.ink, 2.2)));
      put(rc.line(cx, cy - s * 0.3, cx, cy + s * 0.36, opt(C.ink, 2.2)));
    },
    branch(cx, cy, s, c) {
      put(rc.line(cx - s * 0.2, cy - s * 0.4, cx - s * 0.2, cy + s * 0.4, opt(C.ink, 2.8)));
      put(rc.path(`M${cx - s * 0.2},${cy + s * 0.12} Q${cx + s * 0.24},${cy + s * 0.08} ${cx + s * 0.24},${cy - s * 0.26}`, opt(C.ink, 2.8)));
      for (const [x, y] of [[cx - s * 0.2, cy - s * 0.4], [cx - s * 0.2, cy + s * 0.4], [cx + s * 0.24, cy - s * 0.3]]) put(rc.circle(x, y, s * 0.2, opt(c, 2.4, { fill: c, fillStyle: "solid" })));
    },
    link(cx, cy, s, c) {
      put(rc.path(rr(cx - s * 0.5, cy - s * 0.14, s * 0.56, s * 0.28, s * 0.14), opt(c, 3)));
      put(rc.path(rr(cx - s * 0.06, cy - s * 0.14, s * 0.56, s * 0.28, s * 0.14), opt(C.ink, 3)));
    },
    warn(cx, cy, s, c) {
      put(rc.polygon([[cx, cy - s * 0.45], [cx + s * 0.52, cy + s * 0.42], [cx - s * 0.52, cy + s * 0.42]], opt(c, 2.6, tint(c))));
      put(rc.line(cx, cy - s * 0.12, cx, cy + s * 0.14, opt(C.red, 3.6)));
      put(rc.line(cx, cy + s * 0.26, cx, cy + s * 0.28, opt(C.red, 4)));
    },
    check(cx, cy, s, c) { put(rc.linearPath([[cx - s * 0.42, cy], [cx - s * 0.1, cy + s * 0.32], [cx + s * 0.48, cy - s * 0.4]], opt(c, 5))); },
    cross(cx, cy, s) { put(rc.line(cx - s * 0.36, cy - s * 0.36, cx + s * 0.36, cy + s * 0.36, opt(C.red, 4.4))); put(rc.line(cx + s * 0.36, cy - s * 0.36, cx - s * 0.36, cy + s * 0.36, opt(C.red, 4.4))); },
    bulb(cx, cy, s, c) {
      put(rc.circle(cx, cy - s * 0.1, s * 0.66, opt(c, 2.6, tint(C.bulb))));
      put(rc.line(cx - s * 0.15, cy + s * 0.3, cx + s * 0.15, cy + s * 0.3, opt(c, 2.6)));
      put(rc.line(cx - s * 0.11, cy + s * 0.42, cx + s * 0.11, cy + s * 0.42, opt(c, 2.6)));
      for (const a of [-2.4, -1.57, -0.74]) put(rc.line(cx + Math.cos(a) * s * 0.46, cy - s * 0.1 + Math.sin(a) * s * 0.46, cx + Math.cos(a) * s * 0.62, cy - s * 0.1 + Math.sin(a) * s * 0.62, opt(C.bulb, 2.6)));
    } };

  // 글 한 줄에 강조 표시를 얹는다. 형광펜(옅은 강조색)은 글 뒤(back 층)에 깐다
  function mark(el, kind) {
    const b = el.getBBox();
    if (kind === "underline") put(rc.line(b.x - 2, b.y + b.height + 2, b.x + b.width + 2, b.y + b.height + 2, opt(C.red, 3.4)));
    if (kind === "circle") put(rc.ellipse(b.x + b.width / 2, b.y + b.height / 2, b.width + 46, b.height + 30, opt(C.red, 3)));
    if (kind === "box") put(rc.rectangle(b.x - 10, b.y - 6, b.width + 20, b.height + 12, opt(C.red, 2.8)));
    if (kind === "highlight") {
      const g = rc.line(b.x - 6, b.y + b.height * 0.6, b.x + b.width + 6, b.y + b.height * 0.6, opt(C.hl, b.height * 0.72));
      g.setAttribute("class", "hl");
      g.setAttribute("opacity", String(C.hlOp));
      put(g, "back");
    }
  }

  // 흐름 칸: 줄마다 상자·마름모·말풍선으로 그리고 아래로 잇는다
  function flowPart(x, w, y, lines, color) {
    const cx = x + w / 2, size = 28, lh = size * 1.15;
    lines.forEach((raw, i) => {
      const l = line(raw), shape = l.shape || "box";
      const rows = wrap(l.t, size, w - (shape === "diamond" ? 150 : 70), true);
      const tw = Math.max(...rows.map((r) => width(r, size, true)));
      const h = shape === "diamond" ? rows.length * lh + 48 : rows.length * lh + 24;
      const bw = shape === "diamond" ? tw + 110 : shape === "bubble" ? tw + 60 : tw + 40;
      if (i > 0) {
        arrow(cx, y - 34, cx, y - 5, color);
        if (l.via) text(cx + 14, y - 12, l.via, { size: 24, bold: true, color: C.red });
      }
      if (shape === "diamond") put(rc.polygon([[cx, y], [cx + bw / 2, y + h / 2], [cx, y + h], [cx - bw / 2, y + h / 2]], opt(C.ink, 3.2)));
      else if (shape === "bubble") {
        put(rc.ellipse(cx, y + h / 2, bw, h, opt(C.ink, 3.2)));
        put(rc.linearPath([[cx - bw * 0.3, y + h * 0.84], [cx - bw * 0.4, y + h + 16], [cx - bw * 0.15, y + h * 0.96]], opt(C.ink, 3.2)));
      } else put(rc.path(rr(cx - bw / 2, y, bw, h, 10), opt(C.ink, 3.2)));
      let last;
      rows.forEach((r, k) => { last = text(cx, y + h / 2 - ((rows.length - 1) * lh) / 2 + k * lh + size * 0.32, r, { size, bold: true, color: l.em ? C.red : C.ink, anchor: "middle" }); });
      if (l.mark === "circle") put(rc.ellipse(cx, y + h / 2, bw + 40, h + 30, opt(C.red, 3)));
      else if (l.mark) mark(last, l.mark);
      y += h + 40;
    });
  }

  // 고른 안: 강조색 테두리와 오른쪽 위 「고름」
  function pickMark(x, y, w, h) {
    put(rc.path(rr(x - 9, y - 9, w + 18, h + 18, 14), opt(C.red, 4)));
    ICONS.check(x + w - 92, y - 22, 30, C.red);
    text(x + w - 12, y - 12, "고름", { size: 30, bold: true, color: C.red, anchor: "end" });
  }

  // 칸 하나: 칸 색 테두리의 흰 상자, 모서리 꼬리표 번호(label), 머리, 아이콘·줄(가운데로 옮기고 넘치면 줄임), 바닥 메모
  function drawPart(p, i, x, y, w, h, color, label = String(i + 1), icon = true) {
    put(rc.path(rr(x, y, w, h, 10), opt(color, 5, { fill: C.card, fillStyle: "solid" })));
    if (p.mark === "pick") pickMark(x, y, w, h);
    badge(x + 10, y + 6, 20, label, color);

    let hy = y + 50, headEl = null;
    for (const r of wrap(p.head, 34, w - 64, true)) { headEl = text(x + w / 2, hy, r, { size: 34, bold: true, color, anchor: "middle" }); hy += 36; }

    const noteRows = p.note ? wrap(p.note, 23, w - 30) : [], noteLh = 26;
    noteRows.forEach((r, k) => text(x + w / 2, y + h - 16 - (noteRows.length - 1 - k) * noteLh, r, { size: 23, color: C.mut, anchor: "middle" }));
    const availTop = hy, availBottom = y + h - 18 - noteRows.length * noteLh - 6;

    const pg = group(), pb = group(), pf = group();
    pg.append(pb, pf);
    front.append(pg);
    curBack = pb;
    curFront = pf;
    let cy = 0;
    if (icon && p.icon && ICONS[p.icon]) { ICONS[p.icon](x + w / 2, cy + 40, 76, color); cy += 96; }
    if (p.flow) flowPart(x, w, cy, p.lines || [], color);
    else for (const raw of p.lines || []) {
      const l = line(raw), size = 30;
      let last;
      for (const r of wrap(l.t, size, w - 36, l.em)) { last = text(x + w / 2, cy + size * 0.85, r, { size, bold: !!l.em, color: l.em ? C.red : C.ink, anchor: "middle" }); cy += size * 1.3; }
      if (l.mark && last) mark(last, l.mark);
    }
    curBack = back;
    curFront = front;
    if (!pf.childNodes.length) return;
    const bb = pg.getBBox(), availH = Math.max(10, availBottom - availTop);
    const s = Math.min(1, availH / bb.height, (w - 12) / bb.width), mx = x + w / 2;
    pg.setAttribute("transform", `translate(${mx} ${availTop + (availH - bb.height * s) / 2}) scale(${s}) translate(${-mx} ${-bb.y})`);
  }

  // 메모: 왼쪽 띠가 있는 옅은 회색 칸. 높이는 글에 맞추되 주어진 자리를 넘지 않는다
  function drawMemo(x, y, w, h, m) {
    const rows = m.lines.flatMap((l) => wrap(line(l).t, 27, w - 40));
    h = Math.min(h, 30 + (m.head ? 44 : 0) + rows.length * 33 + 16);
    const g = group();
    front.append(g);
    curFront = g;
    put(rc.path(rr(x, y, w, h, 8), { fill: C.memo, fillStyle: "solid", stroke: "none" }));
    put(rc.rectangle(x, y + 4, 7, h - 8, { fill: C.mut, fillStyle: "solid", stroke: "none" }));
    let ty = y + 42;
    if (m.head) {
      text(x + 26, ty, m.head, { size: 31, bold: true, color: C.memoInk });
      ty += 44;
    }
    for (const r of rows) { if (ty > y + h) break; text(x + 26, ty, r, { size: 27, color: C.memoInk }); ty += 33; }
    curFront = front;
  }

  // 비유 칸: 「이를테면…」 머리와 전구
  function drawLike(x, y, w, h, l) {
    put(rc.path(rr(x, y, w, h, 10), opt(C.ink, 3.6, { fill: C.card, fillStyle: "solid" })));
    text(x + 22, y + 44, "이를테면…", { size: 32, bold: true });
    ICONS.bulb(x + w - 40, y + 38, 44, C.ink);
    let ty = y + 92;
    for (const raw of l.lines) for (const r of wrap(line(raw).t, 28, w - 44)) { if (ty > y + h - 8) return; text(x + 22, ty, r, { size: 28 }); ty += 36; }
  }

  // 정리: 강조색 머리표가 달린 「초점」 상자(강조색 테두리·옅은 강조색 바탕), 글은 세로 가운데. 세 줄을 넘으면 글자를 줄인다
  function drawSummary(x, y, w, h, s) {
    put(rc.path(rr(x, y, w, h, 10), opt(C.red, 4.4, { fill: C.card, fillStyle: "solid" })));
    put(rc.path(rr(x, y, w, h, 10), { fill: C.core, fillStyle: "solid", stroke: "none" }));
    put(rc.path(rr(x + 20, y - 18, 92, 36, 5), opt(C.red, 2, { fill: C.red, fillStyle: "solid" })));
    text(x + 66, y + 9, "정리", { size: 28, bold: true, color: C.card, anchor: "middle" });
    let size = 34, rows = wrap(s, size, w - 50, true);
    while ((rows.length > 3 || rows.length * size * 1.25 > h - 24) && size > 20) rows = wrap(s, --size, w - 50, true);
    const lh = size * 1.25, top = y + h / 2 - ((rows.length - 1) * lh) / 2 + size * 0.38;
    rows.forEach((r, k) => text(x + 26, top + k * lh, r, { size, bold: true }));
  }

  // 번호 단계: 단계마다 그 단계를 맡은 칸의 색. 길면 글자를 줄인다
  function drawSteps(x, y, w, steps, colorOf) {
    steps.forEach((raw, k) => {
      const l = line(raw), color = colorOf(l.by, k);
      badge(x + 22, y + 22, 21, String(k + 1), color);
      let size = 30;
      while (size > 20 && width(l.t, size) > w - 62) size--;
      const t = text(x + 56, y + 32, l.t, { size, color: l.em ? C.red : C.ink });
      const b = t.getBBox();
      put(rc.line(b.x, b.y + b.height + 1, b.x + b.width, b.y + b.height, opt(color, 2)));
      if (l.mark) mark(t, l.mark);
      y += 60;
    });
    return steps.length * 60;
  }

  // 따로 묶어 그린 것을 (x, y, w, h) 칸 가운데에 두고, 넘치면 줄인다. draw 는 x + w / 2 를 가운데로, 위를 0 으로 그린다
  function fitIn(draw, x, y, w, h) {
    const g = group(), gb = group(), gf = group();
    g.append(gb, gf);
    front.append(g);
    curBack = gb;
    curFront = gf;
    draw();
    curBack = back;
    curFront = front;
    if (!gf.childNodes.length) return;
    const bb = g.getBBox(), s = Math.min(1, h / bb.height, w / bb.width), mx = x + w / 2;
    g.setAttribute("transform", `translate(${mx} ${y + (h - bb.height * s) / 2}) scale(${s}) translate(${-mx} ${-bb.y})`);
  }
  // 줄 하나를 감싸 가운데 맞춤으로 쓴다(강조 그대로)
  function lineBlock(raw, cx, maxW, size = 30, cy = 0) {
    const l = line(raw);
    let last;
    for (const r of wrap(l.t, size, maxW, l.em)) { last = text(cx, cy + size * 0.85, r, { size, bold: !!l.em, color: l.em ? C.red : C.ink, anchor: "middle" }); cy += size * 1.3; }
    if (l.mark && last) mark(last, l.mark);
    return cy;
  }

  // 비교형: 안을 열, 기준(rows)을 줄로 둔 표. 머리 줄은 안마다 번호와 칸 색, 고른 안은 열 전체에 강조색 테두리
  function drawCompare(x, y, w, h, parts, rows) {
    const labelW = Math.min(260, Math.max(150, ...rows.map((r) => width(r, 28, true) + 40)));
    const colW = (w - labelW) / parts.length, cellW = colW - 34, headH = 84;
    // 칸 바닥 메모는 줄바꿈하고, 가장 긴 메모에 맞춰 맨 아래 줄 높이를 정한다
    const noteRows = parts.map((p) => (p.note ? wrap(p.note, 22, cellW) : []));
    const noteH = Math.max(...noteRows.map((r) => r.length)) ? 14 + 26 * Math.max(...noteRows.map((r) => r.length)) : 0;
    // 줄 높이는 그 줄에서 가장 많이 감싸이는 칸(기준 이름 포함)의 줄 수에 비례해 나눈다(짧은 값만 있는 줄이 자리를 덜 쓴다)
    const need = rows.map((r, k) => Math.max(wrap(r, 28, labelW - 30, true).length, ...parts.map((p) => { const l = p.lines?.[k]; return l ? wrap(line(l).t, 30, cellW, line(l).em).length : 1; })));
    const total = need.reduce((a, b) => a + b, 0), avail = h - headH - noteH, rowY = [];
    need.reduce((acc, n) => (rowY.push(acc), acc + (avail * n) / total), y + headH);
    const rowH = (k) => (avail * need[k]) / total;
    put(rc.path(rr(x, y, w, h, 10), opt(C.ink, 4, { fill: C.card, fillStyle: "solid" })));
    put(rc.line(x + 8, y + headH, x + w - 8, y + headH, opt(C.ink, 3.2)));
    for (let k = 1; k < rows.length; k++) put(rc.line(x + 10, rowY[k], x + w - 10, rowY[k], opt(C.frame, 2.2)));
    if (noteH) put(rc.line(x + 10, y + h - noteH, x + w - 10, y + h - noteH, opt(C.frame, 2.2)));
    put(rc.line(x + labelW, y + 8, x + labelW, y + h - 8, opt(C.ink, 3.2)));
    for (let i = 1; i < parts.length; i++) put(rc.line(x + labelW + i * colW, y + 10, x + labelW + i * colW, y + h - 10, opt(C.frame, 2.2)));
    rows.forEach((r, k) => fitIn(() => {
      let cy = 0;
      for (const s of wrap(r, 28, labelW - 30, true)) { text(x + labelW / 2, cy + 24, s, { size: 28, bold: true, anchor: "middle" }); cy += 34; }
    }, x + 12, rowY[k] + 6, labelW - 24, rowH(k) - 12));
    parts.forEach((p, i) => {
      const cx = x + labelW + i * colW, color = PALETTE[i % PALETTE.length], hx = cx + 50, hw = colW - 60;
      badge(cx + 28, y + headH / 2, 18, String(i + 1), color);
      fitIn(() => {
        let cy = 0;
        for (const s of wrap(p.head, 32, hw, true)) { text(hx + hw / 2, cy + 28, s, { size: 32, bold: true, color, anchor: "middle" }); cy += 36; }
      }, hx, y + 8, hw, headH - 16);
      (p.lines || []).forEach((l, k) => fitIn(() => lineBlock(l, cx + colW / 2, cellW), cx + 8, rowY[k] + 6, colW - 16, rowH(k) - 12));
      if (noteRows[i].length) fitIn(() => noteRows[i].forEach((s, k) => text(cx + colW / 2, 20 + k * 26, s, { size: 22, color: C.mut, anchor: "middle" })), cx + 8, y + h - noteH + 6, colW - 16, noteH - 12);
      if (p.mark === "pick") pickMark(cx + 6, y + 6, colW - 12, h - 12);
    });
  }

  // 전후형: 왼쪽 「전」 칸(회색), 굵은 화살표와 그 위의 바꾼 것(강조색), 오른쪽 「후」 칸(초록)
  function drawChange(x, y, w, h, parts, arrows) {
    const gap = 220, pw = (w - gap) / 2;
    drawPart(parts[0], 0, x, y, pw, h, C.mut, "전");
    drawPart(parts[1], 1, x + pw + gap, y, pw, h, PALETTE[1], "후");
    const midY = y + h / 2, a = arrows[0]; // 입력 검사가 전에서 후로 가는 화살표 하나만 남긴다
    arrow(x + pw + 18, midY, x + pw + gap - 18, midY, C.ink, !!a?.dash, 6);
    const label = a?.label;
    if (!label) return;
    const rows = wrap(label, 30, gap - 30, true);
    rows.forEach((s, k) => text(x + pw + gap / 2, midY - 30 - (rows.length - 1 - k) * 34, s, { size: 30, bold: true, color: C.red, anchor: "middle" }));
  }

  // 중심형: 가운데 핵심(첫 칸)을 큰 타원으로, 가지는 왼쪽·오른쪽·(셋째는 가운데 아래) 칸. 판 전체를 쓰고, 아래 두 모서리에
  // 메모(없으면 비유, 왼쪽)와 정리(오른쪽)를 둔다. 모서리가 있는 쪽 가지 칸은 그만큼 낮다. 가운데와 가지를 가지 색 선으로 잇고,
  // 가운데와 그 가지를 잇는 화살표가 있으면 그 방향의 화살표와 말을 선 위에 쓴다. 가운데 아래 칸은 낮아서 아이콘을 그리지 않는다
  function drawHub(x, y, w, h, parts, arrows) {
    const [core, ...kids] = parts, sideW = 300, gap = 140, cornerW = 360, mx = x + sideW + gap, mw = w - 2 * (sideW + gap);
    // 가지가 둘이면 가운데 아래가 비므로 정리는 모서리 대신 가운데 아래에 둔다
    const third = kids.length > 2, low = !third && B.summary;
    const needL = B.memo ? memoNeed(cornerW - 10, B.memo) : B.like ? likeNeed(cornerW, B.like) : 0, needR = B.summary && third ? summaryNeed(cornerW, B.summary) : 0;
    const cornerH = needL || needR ? Math.min(h * 0.42, Math.max(110, needL, needR + 20)) : 0, cornerY = y + h - cornerH;
    const lh = needL ? h - cornerH - 34 : h, rh = needR ? h - cornerH - 34 : h;
    // 가지가 둘이면 가지 칸을 판 높이 다 늘리지 않고 가운데 높이에 맞춘다(짧은 글에 긴 빈 칸이 생기지 않게)
    // 가지가 둘이면 가운데는 정리 칸 위 높이(avail)의 가운데, 가지 칸은 그 높이에 맞추되 모서리 위로 밀어 올린다
    const lowH = low ? summaryNeed(mw + 120, B.summary) : 0, avail = h - (low ? lowH + 40 : 0);
    const coreH = third ? h * 0.42 : Math.min(avail, h * 0.5, 300);
    const cx = mx + mw / 2, cy = third ? y + coreH / 2 : y + avail / 2;
    const kidSlot = (sx, sh) => { if (third) return [sx, y, sideW, sh]; const kh = Math.min(sh, Math.max(coreH + 80, 340)); return [sx, Math.min(Math.max(y, cy - kh / 2), y + sh - kh), sideW, kh]; };
    const slots = [kidSlot(x, lh), kidSlot(x + w - sideW, rh), [mx - 60, y + coreH + 40, mw + 120, h - coreH - 40]];
    put(rc.ellipse(cx, cy, mw + 40, coreH, opt(C.red, 4.4, { fill: C.card, fillStyle: "solid" })));
    put(rc.ellipse(cx, cy, mw + 40, coreH, { fill: C.core, fillStyle: "solid", stroke: "none" }));
    fitIn(() => {
      let ty = 0;
      for (const s of wrap(core.head, 38, mw * 0.7, true)) { text(cx, ty + 34, s, { size: 38, bold: true, anchor: "middle" }); ty += 42; }
      for (const raw of core.lines || []) ty = lineBlock(raw, cx, mw * 0.74, 27, ty + 4);
    }, cx - mw * 0.4, cy - coreH * 0.36, mw * 0.8, coreH * 0.72);
    kids.forEach((p, k) => {
      const [bx, by, bw, bh] = slots[k], color = PALETTE[k % PALETTE.length];
      drawPart(p, k, bx, by, bw, bh, color, String(k + 1), k < 2);
      // 가지 선: 타원 가장자리에서 가지 칸 가장자리까지
      const ky = Math.min(Math.max(cy, by + 40), by + bh - 40); // 가지 칸이 모서리에 밀려 올라가면 선 끝은 칸 안으로
      const ends = k === 0 ? [cx - mw / 2 - 20, cy, bx + bw + 10, ky] : k === 1 ? [cx + mw / 2 + 20, cy, bx - 10, ky] : [cx, cy + coreH / 2, cx, by - 10];
      const a = arrows.find((r) => (r.from === core.id && r.to === p.id) || (r.from === p.id && r.to === core.id));
      const [x1, y1, x2, y2] = a?.from === p.id ? [ends[2], ends[3], ends[0], ends[1]] : ends;
      if (a) arrow(x1, y1, x2, y2, color, a.dash);
      else put(rc.line(x1, y1, x2, y2, opt(color, 3)));
      if (!a?.label) return;
      const rows = wrap(a.label, 24, k === 2 ? 260 : gap - 20, true), lx = k === 2 ? cx + 16 : (ends[0] + ends[2]) / 2;
      rows.forEach((s, j) => text(lx, (k === 2 ? (y1 + y2) / 2 + 8 : (y1 + y2) / 2 - 16) - (rows.length - 1 - j) * 28, s, { size: 24, bold: true, color, anchor: k === 2 ? "start" : "middle" }));
    });
    if (B.memo) drawMemo(x + 4, cornerY, cornerW - 10, cornerH, B.memo);
    else if (B.like) drawLike(x, cornerY, cornerW, cornerH, B.like);
    if (low) drawSummary(mx - 60, cy + coreH / 2 + 40, mw + 120, lowH, B.summary);
    else if (B.summary) drawSummary(x + w - cornerW, cornerY + 20, cornerW, cornerH - 20, B.summary);
  }

  // 시간 순서: 판을 가로지르는 시간선(끝에 화살표) 위에 칸마다 점. 칸은 위·아래로 번갈아 두고 점과 짧은 선으로 잇는다.
  // 같은 쪽 칸은 두 칸 걸러 오므로 칸 너비는 점 간격의 두 배까지, 판 가장자리 칸은 판 안으로 자른다
  function drawTimeline(x, y, w, h, parts) {
    const n = parts.length, sx = w / n, lineY = y + h / 2, cw = Math.min(2 * sx - 28, 430), ch = h / 2 - 34;
    arrow(x, lineY, x + w, lineY, C.ink, false, 4);
    parts.forEach((p, i) => {
      const px = x + sx * (i + 0.5), color = PALETTE[i % PALETTE.length], up = i % 2 === 0;
      const left = Math.max(x, px - cw / 2), right = Math.min(x + w, px + cw / 2), by = up ? y : lineY + 34;
      drawPart(p, i, left, by, right - left, ch, color, String(i + 1), false);
      put(rc.line(px, up ? lineY - 11 : lineY + 11, px, up ? by + ch + 4 : by - 4, opt(color, 2.6)));
      put(rc.circle(px, lineY, 22, opt(color, 2, { fill: color, fillStyle: "solid" })));
    });
  }

  // 2×2: 왼쪽에 사분면 넷(왼위·오른위·왼아래·오른아래), 아래·왼쪽에 축 화살표와 이름(rows: 가로축·세로축).
  // 정리·메모·비유는 오른쪽 세로 칸에 차례로 쌓는다
  function drawMatrix(x, y, w, h, parts, rows) {
    // 세로 사이는 아래 칸의 「고름」 표시(칸 위 34px)가 위 칸 테두리에 걸리지 않게 넓다
    const side = B.summary || B.memo || B.like ? 400 : 0, axis = 56, gap = 22, vgap = 46;
    const gx = x + (rows[1] ? axis : 0), gw = x + w - (side ? side + 40 : 0) - gx, gh = h - (rows[0] ? axis : 0);
    const cw = (gw - gap) / 2, chh = (gh - vgap) / 2;
    parts.forEach((p, i) => drawPart(p, i, gx + (i % 2) * (cw + gap), y + Math.floor(i / 2) * (chh + vgap), cw, chh, PALETTE[i % PALETTE.length]));
    if (rows[0]) {
      arrow(gx, y + gh + 16, gx + gw, y + gh + 16, C.mut, false, 3);
      text(gx + gw / 2, y + gh + 50, rows[0], { size: 26, bold: true, color: C.mut, anchor: "middle" });
    }
    if (rows[1]) {
      arrow(x + 32, y + gh, x + 32, y + 30, C.mut, false, 3);
      const t = text(x + 14, y + gh / 2, rows[1], { size: 26, bold: true, color: C.mut, anchor: "middle" });
      t.setAttribute("transform", `rotate(-90 ${x + 14} ${y + gh / 2})`);
    }
    if (!side) return;
    const sx0 = x + w - side;
    let sy = y;
    if (B.summary) { const sh = Math.min(y + h - sy - 20, Math.max(110, summaryNeed(side, B.summary))); drawSummary(sx0, sy + 20, side, sh, B.summary); sy += sh + 54; }
    // 서버가 메모와 비유를 함께 두지 않으므로 정리 아래는 둘 중 하나다
    if (B.memo) drawMemo(sx0 + 4, sy, side - 10, Math.min(y + h - sy, memoNeed(side - 10, B.memo)), B.memo);
    else if (B.like) drawLike(sx0, sy, side, Math.min(y + h - sy, likeNeed(side, B.like)), B.like);
  }

  // 아래 줄(메모·비유·정리)의 글이 차지할 높이. 넓이는 drawRest 와 같게 나눈다
  const memoNeed = (w, m) => 30 + (m.head ? 44 : 0) + m.lines.flatMap((l) => wrap(line(l).t, 27, w - 40)).length * 33 + 16;
  const likeNeed = (w, l) => 96 + l.lines.flatMap((r) => wrap(line(r).t, 28, w - 44)).length * 36;
  function summaryNeed(w, s) {
    let size = 34, rows = wrap(s, size, w - 50, true);
    while (rows.length > 3 && size > 20) rows = wrap(s, --size, w - 50, true);
    return rows.length * size * 1.25 + 46;
  }
  function restNeed(x0, w) {
    const need = [];
    let x = x0;
    if (B.memo) { need.push(memoNeed(330, B.memo)); x += 364; }
    if (B.like) { const lw = B.summary ? 520 : x0 + w - x; need.push(likeNeed(lw, B.like)); x += lw + 34; }
    if (B.summary) need.push(summaryNeed(x0 + w - x, B.summary));
    return need.length ? Math.max(110, ...need) : 0;
  }
  function drawRest(x0, y, w, h) {
    let x = x0;
    if (B.memo) { drawMemo(x + 4, y, 330, h, B.memo); x += 364; }
    if (B.like) { const lw = B.summary ? 520 : x0 + w - x; drawLike(x, y, lw, h, B.like); x += lw + 34; }
    if (B.summary) drawSummary(x, y, x0 + w - x, h, B.summary);
  }

  // 판 바탕: 다이어그램 디자인 스킬의 회색 종이(테두리 없음)
  const frame = document.createElementNS(NS, "rect");
  for (const [k, v] of Object.entries({ x: 0, y: 0, width: TALK_W, height: TALK_H, rx: 10, fill: C.board })) frame.setAttribute(k, v);
  back.append(frame);

  // 머리줄(판서 · 받은 시각) 아래 명조 제목. 판 폭을 넘으면 글자를 줄인다(손글씨 글꼴보다 넓은 글꼴에서 40자 제목이 판 밖으로 나갔다)
  const d = new Date(rec.t);
  text(M + 6, 36, `판서 · ${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`, { size: 22, color: C.soft, font: MONO, spacing: "0.12em" });
  const titleW = TALK_W - 2 * M - 20, title = text(M + 4, 90, B.title, { size: 62, weight: 500 });
  if (title.getComputedTextLength() > titleW) title.setAttribute("font-size", (62 * SCALE * titleW) / title.getComputedTextLength());
  if (B.sub) text(M + 6, 136, B.sub, { size: 30, color: C.mut });

  const parts = B.parts || [], steps = B.steps || [], layout = B.layout || "row";
  // 부제가 없을 때 칸 위 32 는 고른 칸의 「고름」 표시 자리다(제목과 겹치지 않게)
  const top = B.sub ? 176 : 140, n = Math.max(1, parts.length), W = TALK_W - 2 * M, H = TALK_H - M - top;
  const box = new Map();
  // 틀마다 판을 나누는 모양이 다르다(48): 가운데와 가지·2×2 는 판 전체를 쓰고 정리·메모를 모서리·오른쪽 칸에 두며,
  // 나머지는 칸 아래 줄에 두되 그 줄은 글이 차지하는 만큼만 높인다(남는 높이는 칸에)
  if (layout === "hub") drawHub(M, top, W, H, parts, B.arrows || []);
  else if (layout === "matrix") drawMatrix(M, top, W, H, parts, B.rows || []);
  else {
    // 칸 높이는 300(시간 순서는 칸이 위아래 두 줄이라 400) 은 남긴다
    const bh = steps.length ? 0 : Math.min(restNeed(M, W), H - 50 - (layout === "timeline" ? 400 : 300));
    const partsH = steps.length ? 190 : bh ? H - 50 - bh : H;
    if (layout === "compare") drawCompare(M, top, W, partsH, parts, B.rows || []);
    else if (layout === "before-after") drawChange(M, top, W, partsH, parts, B.arrows || []);
    else if (layout === "timeline") drawTimeline(M, top, W, partsH, parts);
    else {
      const gap = (B.arrows || []).length ? 82 : 36, colW = (W - gap * (n - 1)) / n;
      parts.forEach((p, i) => {
        const x = M + i * (colW + gap), color = PALETTE[i % PALETTE.length];
        box.set(p.id, { x, w: colW, color });
        drawPart(p, i, x, top, colW, partsH, color);
      });

      // 칸 사이 화살표와 그 위의 말: 출발 칸의 색
      const midY = top + partsH * 0.5;
      for (const a of B.arrows || []) {
        const s = box.get(a.from), t = box.get(a.to);
        if (!s || !t) continue;
        const ltr = s.x < t.x, x1 = ltr ? s.x + s.w + 8 : s.x - 8, x2 = ltr ? t.x - 8 : t.x + t.w + 8;
        arrow(x1, midY, x2, midY, s.color, a.dash);
        if (a.label) text((x1 + x2) / 2, midY - 26, a.label, { size: 28, bold: true, color: s.color, anchor: "middle" });
      }
    }

    let y = top + partsH + 44;
    const colorOf = (by, k) => box.get(by)?.color || PALETTE[k % PALETTE.length];
    if (steps.length) {
      const side = B.memo ? 360 : 0;
      const used = drawSteps(M + 4, y, W - side - 30, steps, colorOf);
      if (B.memo) drawMemo(TALK_W - M - side + 6, y - 4, side - 10, used + 4, B.memo);
      y += used + 30;
      if (B.summary && TALK_H - M - y > 60) drawSummary(M, y, W, TALK_H - M - y, B.summary);
    } else if (bh) drawRest(M, y, W, bh);
  }
  svg.setAttribute("aria-label", talkText(rec));
}

// 화면 읽기 프로그램과 찾기용: 장의 글을 읽는 순서대로 한 줄로
export function talkText(rec) {
  const B = rec.page, out = [B.title, B.sub];
  const headOf = (id) => (B.parts || []).find((p) => p.id === id)?.head || id;
  // 칸 머리 앞: 전후형은 「전」·「후」, 중심형은 가운데와 가지 번호, 2×2 는 사분면 자리(축 이름을 먼저), 나머지는 번호. 비교형의 줄은 기준 이름을 붙여 읽는다
  const lead = (i) => (B.layout === "before-after" ? ["전", "후"][i] + ":" : B.layout === "hub" ? (i ? `${i}.` : "가운데:")
    : B.layout === "matrix" ? ["왼쪽 위", "오른쪽 위", "왼쪽 아래", "오른쪽 아래"][i] + ":" : `${i + 1}.`);
  if (B.layout === "matrix") B.rows?.forEach((r, k) => r && out.push(`${["가로축", "세로축"][k]}: ${r}`));
  (B.parts || []).forEach((p, i) => out.push(`${lead(i)} ${p.head}${p.mark === "pick" ? "(고름)" : ""}`, ...(p.lines || []).map((l, k) => (B.layout === "compare" ? `${B.rows?.[k] || ""} ${line(l).t}`.trim() : line(l).t)), p.note));
  for (const a of B.arrows || []) if (a.label) out.push(`${headOf(a.from)} → ${headOf(a.to)}: ${a.label}`);
  (B.steps || []).forEach((s, i) => out.push(`단계 ${i + 1}. ${line(s).t}`));
  if (B.memo) out.push(B.memo.head, ...B.memo.lines);
  if (B.like) out.push("이를테면", ...B.like.lines);
  if (B.summary) out.push(`정리: ${B.summary}`);
  return "판서: " + out.filter(Boolean).join(" · ");
}
