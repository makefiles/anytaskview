// 화면: 세션 목록, 맨 위 한 줄, 주의 띠, 가운데 그림, 작업 칸(단계 나무), 타임라인, 재생 막대.
// 서버가 SSE 로 보내는 결과(res)를 lib/scene.js 의 applyRes 로 적용한다. 재생도 같은 함수로 처음부터 다시 적용한다.
// 패널 폭·접힘·배율·거르기처럼 이 브라우저에만 남는 값은 localStorage 에 두고, 읽을 때 범위로 자른다.
import { newScene, applyRes, currentStep, own, explainKey, pagesOfTask, pageTaskTitle, MSG_LIMITS, entryText, itemText, searchTerms, matchAll, snippet, drawingStale, DRAW_SLACK, refPath, normPath, agentsRunning, llmRunning, llmSince } from "/lib/scene.js";
import { createCanvas, safeRef, groupSummary, inFinishedGroup, DOC_RE, isDocRef } from "/canvas.js";
import { renderMd, changedLines, blocksAt } from "/doc.js";
import { drawTalk, fontReady } from "/talk.js";

const ST_KO = { todo: "할 일", doing: "진행", done: "끝", fail: "실패", blocked: "막힘", wait: "승인 대기" };
const ST_ICO = { todo: "○", doing: "▶", done: "✓", fail: "✗", blocked: "‼", wait: "…" };
const SESS_KO = { working: "작업 중", input: "입력 필요", idle: "쉼", ended: "끝" };
const SESS_ICO = { working: "▶", input: "?", idle: "○", ended: "–" };
const RUN_KO = { running: "실행 중", done: "끝", fail: "실패", wait: "승인 대기", unknown: "알 수 없음", background: "뒤에서 실행", stopped: "멈춤" };
const NOTE_KO = { why: "이유", decision: "결정", blocked: "막힘", wait: "승인 대기" };
const MSG_KIND_KO = { comment: "의견", instruction: "지시" };
const MSG_STATE_KO = { queued: "대기", sent: "보냄", expired: "만료" };
const WHY_KO = { thread: "앞 대화에서 이어짐", claude: "Claude 가 고름", repo: "저장소", phrase: "이어받기 문구", hand: "사용자가 넣음" };
const STALL_MS = 5 * 60_000;
const ONLY_TL = new URLSearchParams(location.search).get("only") === "tl";
const ONLY_DOC = new URLSearchParams(location.search).get("only") === "doc"; // 문서 창의 ↗ 새 창: 문서만 넓게
// 화판 쓰기 열쇠: scripts/atv board --url 주소의 #w= 로 온다. localStorage 는 포트까지 갈라 두므로 다른 포트의 페이지가 읽지 못한다
(() => {
  const m = location.hash.match(/[#&]w=([A-Za-z0-9_-]{32,})/);
  if (!m) return;
  try { localStorage.setItem("atv.w", m[1]); } catch { /* 저장이 막히면 쓰기는 못 한다 */ }
  history.replaceState(null, "", location.pathname + location.search);
})();

const $ = (id) => document.getElementById(id);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
// index.html 의 SVG 심벌(아이콘·로고)을 쓴다. 글자 노드가 없어 단추의 textContent 는 그대로다
function icon(id, cls) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  svg.setAttribute("class", cls);
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", `#${id}`);
  svg.append(use);
  return svg;
}
const setIcon = (svg, id) => { const use = svg.querySelector("use"); if (use.getAttribute("href") !== `#${id}`) use.setAttribute("href", `#${id}`); };
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* 저장이 막힌 브라우저에서도 화면은 돈다 */ } },
  json(k, fallback) { try { const v = JSON.parse(this.get(k)); return v && typeof v === "object" ? v : fallback; } catch { return fallback; } },
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, fallback) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

function fmtDur(ms) {
  if (!(ms >= 0)) return "";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  if (m < 10) return `${m}분 ${s % 60}초`;
  if (m < 60) return `${m}분`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}
function fmtAgo(t, now) {
  const d = now - t;
  if (d < 60_000) return "방금";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}분 전`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}시간 전`;
  return new Date(t).toLocaleDateString("ko-KR");
}
// 단계에 걸린 시간은 분 단위로 보인다(초 단위는 1초마다 바뀌어 눈을 끈다)
function fmtMin(ms) {
  if (!(ms >= 0)) return "";
  const m = Math.floor(ms / 60_000);
  return m < 1 ? "1분 미만" : m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간 ${m % 60}분`;
}
const pad2 = (n) => String(n).padStart(2, "0");
const fmtClock = (t) => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };
const base = (p) => String(p || "").split("/").filter(Boolean).pop() || p || "";
// 세션 이름: 화판·Claude 에서 붙인 이름 > Claude Code 의 자동 요약 제목 > 첫 입력 > 폴더
const sessName = (s) => s.name || s.ai || s.title || base(s.cwd) || s.id.slice(0, 8);
// 이름이 첫 입력과 다르면 마우스를 올렸을 때 첫 입력도 보인다
const firstInput = (s) => (s.title && s.title !== sessName(s) ? `\n첫 입력: ${s.title}` : "");

// ---- 상태 ----
const state = {
  sessions: new Map(),   // id → 요약
  sid: null,
  scene: newScene(),
  seq: 0,
  snapped: false,        // 보는 세션의 스냅샷을 받았다(그 뒤의 변경만 적용한다)
  es: null,
  replay: null,          // { records, idx, scene } 재생 중일 때만
  replayLoading: null,   // 재생 기록을 받는 동안 온 변경
  replayToken: 0,        // 기록 요청 번호. 세션을 바꾸면 늘려 늦게 온 옛 응답을 버린다
  play: null,            // { end, timer } 재생 단추로 흘려 보는 중일 때만. end 는 누른 때의 마지막 기록
  markerSeq: null,       // 「여기부터 새것」 표시 기준
  renderQueued: false,
  tlTopSeq: 0,           // 타임라인을 맨 위(최신)에서 마지막으로 본 사건 번호
  followed: null,        // 따라가기로 마지막에 옮겨 간 부품 id
  projects: { projects: {}, members: {} }, // 프로젝트 정의·소속(서버의 projects.json)
  config: { resume: null, trashDays: 30, diffKB: 16 }, // 서버 설정(이어받기 문구, 지난 대화를 휴지통으로 옮기기까지 날수·null 이면 끔, 수정 diff 보관 KB·0 이면 끔)
  dragging: null,        // 목록에서 끌고 있는 세션 id
  tlAgent: null,         // 타임라인을 이 하위 에이전트의 줄만 보이게 거르는 중(이름표를 눌렀을 때)
  planOpen: new Map(),   // 작업 칸에서 사용자가 펼치거나 접은 줄: 키 → true(펼침)·false(접음). 세션을 바꾸면 비운다
  talkKey: null,         // 판서 칸에서 보고 있는 장(장 키). 세션을 바꾸면 비운다
  talkTail: false,       // 그 장이 끝 장이다: 새 장이 오면 그 장으로 넘어간다
  talkAsked: null,       // 「판서 부탁」 을 보낸 「세션|작업 키」. 그 작업의 장이 올 때까지 단추를 끈다
};

function theme() {
  const t = document.documentElement.dataset.theme;
  if (t) return t;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const canvas = createCanvas($("canvas"), {
  onCopy: openRef,
  onDiff: openRefDiff, // 상자의 「수정됨」 표
  notesFor: (id) => { const scene = viewScene(), from = bornT(scene, id); return scene.timeline.filter((e) => e.type === "note" && e.on === id && !(e.t < from)); },
  mailFor: (id) => { const ms = msgsTo(viewScene(), id); return ms.length ? mailBadge(ms) : null; },
  onMail: (id) => { const e = canvas.elementOf(id); if (e) askAbout(e); },
  getTheme: theme,
  // 배치를 고를 때 쓰는 칸 크기(100% 기준). 지금 배율로 나누면 줄여 둔 화면에서는 긴 띠도 「다 들어간다」가 되어 그대로 남는다
  getViewport: () => ({ w: scroller.clientWidth - 32, h: scroller.clientHeight - 32 }),
  // 도형 옮기기(Ctrl + 왼쪽 끌기·Shift + 화살표): 옮긴 자리는 화판 기록에 남는다
  canMove: () => (!canWrite() ? "도형을 옮기려면 화판 쓰기 열쇠가 필요합니다(맨 위 「쓰기 열쇠 없음」 의 설명)" : state.replay || state.replayLoading ? "다시 보기 중에는 옮기지 않습니다. 「실시간」 으로 돌아온 뒤 옮겨 주세요" : null),
  onMove: async (id, pos, inAt) => (await boardOp({ op: "move", sid: state.sid, id, in: inAt, ...(pos ? pos : { x: null }) })).ok,
  onRefuse: toast,
  getZoom: () => view.zoom,
  onPlaced: () => { if (askFor && !askBtn.hidden && $("canvas").contains(askFor)) showAsk(askFor); placeComposer(); },
  onFold: () => queueRender("view"), // 접고 펼친 뒤에도 상자마다의 보내기 표시를 다시 단다
});

const viewScene = () => (state.replay ? state.replay.scene : state.scene);
// 그 상자·단계에 보낸 글(대기·보냄·만료 모두)
// 끝난 단계의 id 를 다시 써도 거르지 않는다. 아직 대기 중인 글은 그대로 전해지므로 보여야 한다
const msgsTo = (scene, id) => Object.values(scene.msgs || {}).filter((m) => m.target?.id === id);
// 끝난 단계의 id 를 새 제목으로 다시 쓴 시각(lib/scene.js planOp). 그 전에 이 id 에 붙은 파일·명령·메모는 옛 단계의 것이다
const bornT = (scene, id) => own(scene.items, id)?.bornT || 0;
// 보낸 글 수 표시의 글과 툴팁
function mailBadge(msgs) {
  const q = msgs.filter((m) => m.state === "queued").length;
  return { text: `✉${msgs.length}`, queued: q > 0, title: `이 대상에 보낸 글 ${msgs.length}개${q ? ` · 대기 ${q}` : ""} · 누르면 보내기 창` };
}
const viewNow = () => (state.replay ? state.replay.records[state.replay.idx]?.t || Date.now() : Date.now());

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 1600);
}
async function copyRef(ref) {
  try { await navigator.clipboard.writeText(ref); toast(`복사함: ${ref}`); }
  catch { toast(`복사하지 못했습니다: ${ref}`); }
}

// 화판 쓰기(이름·묶음·메시지·지우기). 같은 요청을 다시 보내도 서버가 한 번만 처리하도록 요청 id(rid)를 붙인다
async function boardOp(body) {
  try {
    const r = await fetch("/api/board", {
      method: "POST",
      headers: { "content-type": "application/json", "x-atv-board": store.get("atv.w") || "" },
      body: JSON.stringify({ ...body, rid: crypto.randomUUID() }),
    });
    const out = r.headers.get("content-type")?.startsWith("application/json") ? await r.json() : { ok: false, msg: await r.text() };
    if (!out.ok) toast(out.msg || `실패 ${r.status}`);
    return out;
  } catch {
    toast("화판 서버에 닿지 못했습니다");
    return { ok: false };
  }
}
// 보고 있는 id 는 세션이다. isProj: 있는 프로젝트 id 인가
const isProj = (id) => !!id && Object.hasOwn(state.projects.projects, id);
const known = (id) => state.sessions.has(id);
const projOf = (sid) => {
  const m = Object.hasOwn(state.projects.members, sid) ? state.projects.members[sid] : null;
  return m && m.pid && isProj(m.pid) ? m.pid : null;
};

// ---- 패널 폭·접힘 ----
// left 는 px, right·plan 은 비율. 화면 크기가 바뀌어도 같은 느낌이 나게 하고, 쓸 때마다 범위로 자른다.
// layout 에는 사용자가 고른 값을 두고 자른 값은 shown 에만 둔다(좁은 창에서 줄어든 폭이 저장되면 창을 넓혀도 돌아오지 않는다)
const LAYOUT_DEFAULT = { left: 300, right: 0.3, plan: 0.4, foldLeft: false, foldPlan: false, foldTl: false };
const layout = { ...LAYOUT_DEFAULT, ...store.json("atv.layout", {}) };
const shown = { left: LAYOUT_DEFAULT.left, right: LAYOUT_DEFAULT.right, plan: LAYOUT_DEFAULT.plan }; // 지금 화면에 쓴 값
const main = document.querySelector("main"), side = $("side");

function applyLayout() {
  const W = main.clientWidth || window.innerWidth, H = side.clientHeight || 400;
  // 목록은 560px 까지 넓히되, 오른쪽 칸(최소 300px)과 그림 칸(화면 30%)이 들어갈 자리를 남긴다
  shown.left = clamp(num(layout.left, LAYOUT_DEFAULT.left), 160, Math.max(160, Math.min(560, W - 312 - 0.3 * W)));
  const left = layout.foldLeft ? 40 : shown.left;
  // 오른쪽: 300px~화면 60%, 그림 칸은 화면 30% 이상 남긴다
  const rightMax = Math.max(300, Math.min(0.6 * W, W - left - 12 - 0.3 * W));
  const right = clamp(num(layout.right, LAYOUT_DEFAULT.right) * W, 300, rightMax);
  shown.right = right / W;
  shown.plan = clamp(num(layout.plan, LAYOUT_DEFAULT.plan), 0.1, 0.9);
  main.style.setProperty("--w-left", `${shown.left}px`);
  main.style.setProperty("--w-right", `${Math.round(right)}px`);
  side.style.setProperty("--h-plan", `${Math.round(clamp(shown.plan * H, 80, Math.max(80, H - 86)))}px`);
  main.classList.toggle("fold-left", !!layout.foldLeft);
  side.classList.toggle("fold-plan", !!layout.foldPlan);
  side.classList.toggle("fold-tl", !!layout.foldTl);
  $("fold-sessions").textContent = layout.foldLeft ? "▶" : "◀";
  $("fold-sessions").title = layout.foldLeft ? "세션 목록 펴기" : "세션 목록 접기";
  for (const [id, folded, what] of [["fold-plan", layout.foldPlan, "작업"], ["fold-tl", layout.foldTl, "타임라인"]]) {
    $(id).textContent = folded ? "▸" : "▾";
    $(id).title = `${what} ${folded ? "펴기" : "접기"}`;
    $(id).setAttribute("aria-expanded", String(!folded));
  }
}
const saveLayout = () => store.set("atv.layout", JSON.stringify(layout));

// 경계선: 끌기, 두 번 눌러 기본값, 화살표 키로 16px 씩. 끌기·화살표 키는 화면에 보이는 값에서 시작하고,
// 끝나면 보이는 값(범위 안)을 고른 값으로 남긴다. key 는 이 경계선이 바꾸는 layout 값이다
function splitter(id, key, { onMove, reset, step }) {
  const bar = $(id);
  const commit = () => { layout[key] = shown[key]; saveLayout(); };
  bar.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    bar.setPointerCapture(ev.pointerId);
    bar.classList.add("drag");
    // 누른 자리에서 움직인 거리만큼만 바꾼다(손잡이 가운데를 잡아도 폭이 튀지 않게)
    const start = { x: ev.clientX, y: ev.clientY, ...shown };
    let moved = false; // 누르기만 하고 떼면(초점만 옮김) 고른 값을 그대로 둔다
    const move = (e) => { moved = true; onMove(e.clientX - start.x, e.clientY - start.y, start); applyLayout(); };
    const up = () => {
      bar.classList.remove("drag");
      bar.removeEventListener("pointermove", move);
      if (moved) commit();
      queueRender();
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up, { once: true });
    bar.addEventListener("pointercancel", up, { once: true });
  });
  bar.addEventListener("dblclick", () => { reset(); applyLayout(); saveLayout(); });
  bar.addEventListener("keydown", (ev) => {
    const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[ev.key];
    if (!d) return;
    ev.preventDefault();
    layout[key] = shown[key];
    step(d * 16);
    applyLayout();
    commit();
  });
}
splitter("split-left", "left", {
  onMove: (dx, dy, s) => { layout.left = s.left + dx; },
  reset: () => { layout.left = LAYOUT_DEFAULT.left; },
  step: (d) => { layout.left += d; },
});
splitter("split-right", "right", {
  onMove: (dx, dy, s) => { layout.right = s.right - dx / (main.clientWidth || 1); },
  reset: () => { layout.right = LAYOUT_DEFAULT.right; },
  step: (d) => { layout.right -= d / (main.clientWidth || 1); },
});
splitter("split-side", "plan", {
  onMove: (dx, dy, s) => { layout.plan = s.plan + dy / (side.clientHeight || 1); },
  reset: () => { layout.plan = LAYOUT_DEFAULT.plan; },
  step: (d) => { layout.plan += d / (side.clientHeight || 1); },
});
for (const [id, key] of [["fold-sessions", "foldLeft"], ["fold-plan", "foldPlan"], ["fold-tl", "foldTl"]]) {
  $(id).addEventListener("click", () => { layout[key] = !layout[key]; applyLayout(); saveLayout(); queueRender(); });
}
window.addEventListener("resize", applyLayout);

// ---- 그림 배율과 따라가기 ----
const scroller = $("canvas-scroll"), sizer = $("zoom-sizer"), canvasEl = $("canvas");
const savedZoom = Number(store.get("atv.zoom") || "1"); // 저장값이 없을 때 Number(null)=0 이 되지 않게 한다
const view = { zoom: clamp(num(savedZoom, 1) || 1, 0.4, 2), follow: store.get("atv.follow") !== "0" };
function fitSizer() {
  sizer.style.width = `${Math.ceil(canvasEl.offsetWidth * view.zoom) + 32}px`;
  sizer.style.height = `${Math.ceil(canvasEl.offsetHeight * view.zoom) + 32}px`;
}
// 배율을 바꿔도 (cx, cy) 화면 점 아래의 그림 자리가 그대로 있게 스크롤을 옮긴다
function setZoom(z, cx = scroller.clientWidth / 2, cy = scroller.clientHeight / 2) {
  z = clamp(Math.round(z * 100) / 100, 0.4, 2);
  const gx = (scroller.scrollLeft + cx - 16) / view.zoom, gy = (scroller.scrollTop + cy - 16) / view.zoom;
  view.zoom = z;
  canvasEl.style.transform = `scale(${z})`;
  fitSizer();
  scroller.scrollLeft = gx * z + 16 - cx;
  scroller.scrollTop = gy * z + 16 - cy;
  $("zoom-label").textContent = `${Math.round(z * 100)}%`;
  store.set("atv.zoom", String(z));
}
function zoomFit() {
  const w = canvasEl.offsetWidth, h = canvasEl.offsetHeight;
  if (!w || !h) return setZoom(1);
  setZoom(clamp(Math.min((scroller.clientWidth - 32) / w, (scroller.clientHeight - 32) / h), 0.4, 1));
  scroller.scrollLeft = 0;
  scroller.scrollTop = 0;
}
function setFollow(on) {
  view.follow = on;
  $("follow").setAttribute("aria-pressed", String(on));
  store.set("atv.follow", on ? "1" : "0");
  if (on) { state.followed = null; followNow(); }
}
new ResizeObserver(fitSizer).observe(canvasEl);
scroller.addEventListener("wheel", (ev) => {
  if (!(ev.ctrlKey || ev.metaKey)) { if (view.follow) setFollow(false); return; }
  ev.preventDefault();
  const r = scroller.getBoundingClientRect();
  setZoom(view.zoom * (ev.deltaY < 0 ? 1.1 : 1 / 1.1), ev.clientX - r.left, ev.clientY - r.top);
}, { passive: false });
scroller.addEventListener("pointerdown", () => { if (view.follow) setFollow(false); });
// 끌어 옮기기: 그림이 칸보다 크면 왼쪽 단추로 잡고 끌어 상하좌우로 옮긴다. 4px 넘게 움직여야 끌기로 보고,
// 끌기 뒤의 클릭은 막는다(상자를 누르면 경로를 복사하므로). 단추·입력 칸·말풍선 위에서는 끌지 않는다.
// 글자 위에서 끌면 옮기지 않고 글자를 고른다(복사하려고). 옮기려면 빈 곳을 끈다
const pan = { id: null, x: 0, y: 0, left: 0, top: 0, moved: false };
const PAN_SKIP = "button, input, textarea, a, .badge, .lbl, .pnote, .fsum, .ref, .body, .num, .row, .elabel, .tbl, .msvg text, .msvg foreignObject";
const scrollable = () => scroller.scrollWidth > scroller.clientWidth + 1 || scroller.scrollHeight > scroller.clientHeight + 1;
scroller.addEventListener("pointerdown", (ev) => {
  if (ev.button !== 0 || ev.ctrlKey || ev.pointerType === "touch" || !scrollable() || ev.target.closest(PAN_SKIP)) return; // Ctrl 이면 도형 옮기기
  Object.assign(pan, { id: ev.pointerId, x: ev.clientX, y: ev.clientY, left: scroller.scrollLeft, top: scroller.scrollTop, moved: false });
});
scroller.addEventListener("pointermove", (ev) => {
  if (ev.pointerId !== pan.id) return;
  if (!(ev.buttons & 1)) { panEnd(ev); return; } // 칸 밖에서 놓아 pointerup 을 못 받았으면 여기서 끝낸다
  const dx = ev.clientX - pan.x, dy = ev.clientY - pan.y;
  if (!pan.moved && Math.hypot(dx, dy) < 4) return;
  if (!pan.moved) { pan.moved = true; scroller.setPointerCapture(ev.pointerId); scroller.classList.add("panning"); }
  scroller.scrollLeft = pan.left - dx;
  scroller.scrollTop = pan.top - dy;
});
function panEnd(ev) {
  if (ev.pointerId !== pan.id) return;
  pan.id = null;
  scroller.classList.remove("panning");
  // 끌기 바로 뒤에 오는 클릭 하나만 막는다(클릭이 오지 않는 경우에 다음 진짜 클릭을 먹지 않게 다음 차례에 푼다)
  if (pan.moved) { pan.swallow = true; setTimeout(() => { pan.swallow = false; }, 0); }
}
scroller.addEventListener("click", (e) => { if (pan.swallow) { e.stopPropagation(); e.preventDefault(); } }, { capture: true });
scroller.addEventListener("pointerup", panEnd);
scroller.addEventListener("pointercancel", panEnd);
const panRO = new ResizeObserver(() => scroller.classList.toggle("pannable", scrollable()));
panRO.observe(sizer);
panRO.observe(scroller);
scroller.addEventListener("keydown", () => { if (view.follow) setFollow(false); });
$("zoom-in").addEventListener("click", () => setZoom(view.zoom * 1.25));
$("zoom-out").addEventListener("click", () => setZoom(view.zoom / 1.25));
$("zoom-100").addEventListener("click", () => setZoom(1));
$("zoom-fit").addEventListener("click", zoomFit);
// 옮긴 도형을 모두 자동 자리로(Claude 가 고른 배치로) 되돌린다
$("auto-place").addEventListener("click", () => { if (state.sid && canWrite() && !state.replay && !state.replayLoading) boardOp({ op: "move", sid: state.sid, all: true }); });
$("follow").addEventListener("click", () => setFollow(!view.follow));

// 부품이 보이도록 그림을 옮긴다(배율 반영). center 면 가운데로
function revealPart(id, { center = true, flash = true } = {}) {
  const e = canvas.elementOf(id);
  if (!e) return false;
  const x = e.offsetLeft * view.zoom + 16, y = e.offsetTop * view.zoom + 16; // 부품의 offsetParent 는 #canvas 다
  const w = e.offsetWidth * view.zoom, h = e.offsetHeight * view.zoom;
  const inView = x >= scroller.scrollLeft && y >= scroller.scrollTop && x + w <= scroller.scrollLeft + scroller.clientWidth && y + h <= scroller.scrollTop + scroller.clientHeight;
  if (!inView || center) scroller.scrollTo({ left: x + w / 2 - scroller.clientWidth / 2, top: y + h / 2 - scroller.clientHeight / 2, behavior: "smooth" });
  if (flash) { e.classList.remove("flash"); void e.offsetWidth; e.classList.add("flash"); }
  return true;
}
// 진행 중인 부품: 목록 항목이면 그 목록 상자로 올린다
function doingPart(scene) {
  let hit = null;
  for (const it of Object.values(scene.items)) {
    if (it.status !== "doing" || it.kind === "step" || it.kind === "edge") continue;
    let p = it;
    for (let i = 0; p && p.kind === "item" && i < 10; i++) p = own(scene.items, p.in);
    if (p && (!hit || it.ord > hit.ord)) hit = { id: p.id, ord: it.ord };
  }
  return hit && hit.id;
}
function followNow() {
  if (!view.follow || state.replay || canvas.busy()) return; // 재는 중에는 자리가 틀리다. 배치가 끝나면 다시 불린다
  const id = doingPart(viewScene());
  if (!id || id === state.followed) return;
  if (revealPart(id, { center: false, flash: false })) state.followed = id;
}

// ---- 서버 연결 ----
// 탭·새 창은 SharedWorker(hub.js)의 연결 하나를 나눠 쓴다. 브라우저는 한 주소에 연결을 여섯 개까지만 열어
// 탭마다 연결하면 일곱 번째 탭부터 멈춘다. SharedWorker 가 없거나 뜨지 않으면 탭마다 연결한다
// SharedWorker 는 탭이 하나라도 열려 있으면 살아 있어, 판을 올린 뒤 새로 고친 탭도 옛 worker 에 붙는다.
// hub.js 나 /api/sub 의 약속을 바꾸면 HUB_VERSION 을 올려 새 worker 를 따로 띄운다(주소가 다르면 다른 worker)
const HUB_VERSION = 1;
// 살아 있던 worker 는 붙자마자 목록을 보내는데, 받을 통로(target)는 connect 가 만든다. 그래서 connect 바로 앞에서 띄운다
// (사이에 await 가 끼면 목록을 잃어 세션이 뜨지 않았다)
let hub = null;
function startHub() {
  try {
    if (typeof SharedWorker === "function") {
      const w = new SharedWorker(`/hub.js?v=${HUB_VERSION}`, { name: "atv-hub" });
      hub = { port: w.port, target: null };
      w.port.onmessage = (ev) => hub?.target?.dispatchEvent(new MessageEvent(ev.data.ev, { data: ev.data.data }));
      w.addEventListener("error", () => { if (hub) { hub = null; connect(state.sid); } });
    }
  } catch { hub = null; }
}
// EventSource 처럼 쓰는 사건 통로. 나눠 쓰는 연결이면 worker 에 보는 세션을 알리고, 그 세션은 스냅샷부터 다시 받는다
function openEvents(sid) {
  if (!hub) return new EventSource(sid ? `/events?session=${encodeURIComponent(sid)}` : "/events");
  const t = new EventTarget();
  t.close = () => { if (hub?.target === t) hub.target = null; };
  hub.target = t;
  hub.port.postMessage({ want: sid });
  return t;
}
function connect(sid) {
  if (state.es) state.es.close();
  if (sid !== state.sid) { leaveSession(); closeDoc(false); Object.assign(docs, { sid: null, key: null, list: [], total: 0, all: false, showHidden: false, filter: "", renderKey: null }); }
  $("plan-now").classList.remove("live"); // 새 세션의 상태를 받기 전까지 앞 세션의 반짝임을 남기지 않는다
  state.sid = sid;
  state.scene = newScene();
  state.seq = 0;
  state.snapped = false;
  stopPlay();
  state.replay = null;
  state.replayLoading = null;
  state.replayToken++; // 받는 중이던 다른 세션의 기록은 버린다
  state.tlTopSeq = 0;
  state.tlAgent = null; // 에이전트 id 는 세션마다 다르다
  state.followed = null;
  canvas.reset();
  tlCache = new Map();
  state.tlFocus = null;
  state.planReveal = null;
  state.planOpen = new Map();
  state.talkKey = null;
  state.talkTail = false;
  state.talkAsked = null;
  talkSeen = sid ? store.json(`atv.talkSeen.${sid}`, {}) : {};
  talkSig = "";
  state.markerSeq = sid ? Number(store.get(`atv.seen.${sid}`) || 0) : null;
  if (sid) history.replaceState(null, "", `${location.search}#s=${encodeURIComponent(sid)}`);
  const es = openEvents(sid);
  state.es = es;
  queueDocs(0);
  es.addEventListener("list", (ev) => {
    state.sessions = new Map(JSON.parse(ev.data).map((s) => [s.id, s]));
    if (!state.sid || !known(state.sid)) { const pick = defaultSession(); if (pick && pick !== state.sid) return connect(pick); }
    queueRender();
  });
  es.addEventListener("sess", (ev) => {
    const s = JSON.parse(ev.data), old = state.sessions.get(s.id);
    state.sessions.set(s.id, s);
    if (!state.sid) return connect(s.id); // 처음 생긴 세션을 바로 보여 준다
    if (movesOn(old, s)) { connect(s.id); toast("이어진 새 대화로 옮겼습니다(맨 위 ◀ 로 앞 대화)"); return; }
    // 바쁜 세션은 사건마다 마지막 활동 시각만 바뀐 요약을 보낸다. 목록의 「n분 전」·활동순은 2초 늦어도 되므로 모아서 그린다
    // 이번 차례 활동(turn)도 명령마다 바뀌므로 같이 모아 그린다
    const rest = ({ lastT, seq, turn, ...x }) => JSON.stringify(x);
    if (old && rest(old) === rest(s)) {
      state.listTimer ||= setTimeout(() => { state.listTimer = 0; queueRender("list"); }, 2000);
      return;
    }
    // 보는 화면이 이 세션의 요약을 쓰는 경우(같은 줄의 대화, 이 세션을 받는 쪽으로 연 보내기 창·모은 글)만
    // 화면 전체를, 아니면 목록만 다시 그린다
    if (old && old.edits !== s.edits && inDocScope(s.id)) queueDocs(800); // 같은 범위의 다른 대화가 파일을 고쳤다
    const uses = rootOf(s.id) === rootOf(state.sid) || ask?.sid === s.id || compose.basket.sid === s.id;
    queueRender(uses ? "all" : "list");
  });
  // 서버는 프로젝트를 목록보다 먼저 보낸다(보던 id 가 프로젝트인지 목록을 받을 때 알아야 한다)
  es.addEventListener("projects", (ev) => {
    state.projects = JSON.parse(ev.data);
    queueDocs(); // 보는 대화의 프로젝트 소속이 바뀌면 문서 범위도 바뀐다
    queueRender();
  });
  // 다른 탭에서 문서를 고정·숨겼다
  es.addEventListener("docs", (ev) => { if (JSON.parse(ev.data).key === docs.key) queueDocs(0); });
  es.addEventListener("config", (ev) => {
    state.config = JSON.parse(ev.data);
    // 다시 붙은 서버가 다른 코드(새 판으로 갈아 끼운 서버)면 이 페이지도 새 판으로 다시 읽는다. 쓰던 글은 초안으로 남아 있다
    if (state.code && state.config.code && state.config.code !== state.code) location.reload();
    state.code ||= state.config.code;
  });
  // 다른 탭이나 이 탭에서 지운 대화·푼 프로젝트. 보던 것이 지워졌으면 다른 대화로 옮겨 간다
  es.addEventListener("drop", (ev) => {
    const ids = JSON.parse(ev.data);
    for (const id of ids) {
      state.sessions.delete(id);
      try { localStorage.removeItem(`atv.seen.${id}`); localStorage.removeItem(`atv.talkSeen.${id}`); } catch { /* 저장이 막혀도 화면은 돈다 */ }
    }
    if (ask && ids.includes(ask.sid)) closeComposer(false);
    // 지운 대화의 초안은 버린다(사용자가 지운 것). 모은 글은 자동으로 버리지 않고 띠에 「받을 대화가 없음」 으로 둔다
    if (Object.keys(compose.drafts).some((k) => ids.includes(k.split(" ")[0]))) {
      changeCompose((c) => { for (const k of Object.keys(c.drafts)) if (ids.includes(k.split(" ")[0])) delete c.drafts[k]; });
    }
    if (ids.includes(state.sid)) return connect(defaultSession());
    queueRender();
  });
  es.addEventListener("snap", (ev) => {
    const d = JSON.parse(ev.data);
    if (d.id !== state.sid) return;
    state.scene = d.scene;
    state.seq = d.seq;
    state.snapped = true;
    stopPlay();
    state.replay = null;
    state.replayLoading = null;
    state.replayToken++;
    canvas.invalidate();
    tlCache = new Map();
    if (finder.open) renderSearch(false); // 다른 세션으로 옮겨 다시 찾는 중이면 그 세션 기준으로
    queueRender();
  });
  es.addEventListener("res", (ev) => {
    const d = JSON.parse(ev.data);
    // 다른 세션 것이거나 스냅샷 전에 온 것(나눠 쓰는 연결에서 세션을 바꾸는 사이에 이미 오던 것)은 버린다
    if (d.id !== state.sid || !state.snapped || d.seq <= state.seq) return;
    if (d.seq !== state.seq + 1) { connect(state.sid); return; } // 빠진 것이 있다: 스냅샷부터 다시 받는다
    applyRes(state.scene, d.res);
    state.seq = d.seq;
    const rec = { seq: d.seq, t: d.t, res: d.res };
    if (state.replay) state.replay.records.push(rec);
    else if (state.replayLoading) state.replayLoading.push(rec); // 기록을 받는 사이에 온 변경은 받은 뒤에 이어 붙인다
    docOnRes(d.res);
    queueRender("view"); // 세션 목록은 요약(sess)이 올 때 그린다
  });
}

// 보던 대화가 /clear 로 끝나고 이어진 새 대화에 첫 입력이 왔다: 화면도 새 대화로 옮긴다(사용자 결정 2026-12-01).
// 이어받기 문구가 이은 대화는 prev 가 첫 입력과 함께 생기므로 여기 걸리지 않는다. 재생·문서 읽기·보내기 창을 쓰는 중이면 두고,
// 떼어 낸 타임라인·문서 창도 둔다(창 이름이 그 대화에 묶여 있고 돌아갈 단추가 없다)
function movesOn(old, s) {
  if (!old || old.title || !s.title) return false;
  if (state.replay || state.replayLoading || docView || ask || ONLY_TL || ONLY_DOC) return false;
  const cur = state.sessions.get(state.sid);
  if (cur?.status !== "ended" && cur?.agent !== "codex") return false; // Codex 는 /clear 한 앞 대화의 끝이 오지 않는다
  let from = old.prev;
  for (let n = 0; n < 20 && from !== state.sid && state.sessions.get(from)?.empty; n++) from = state.sessions.get(from).prev; // 입력 없이 다시 /clear 한 대화는 건너뛴다
  return from === state.sid;
}

// 문서를 떠날 때 SSE 를 닫는다. 닫지 않으면 뒤로 가기 캐시(bfcache)에 든 옛 문서가 연결을 쥔 채 남아, 한 호스트에
// 6개까지인 브라우저 연결이 차서 같은 탭에서 다섯 번쯤 새로 열면 화판이 뜨지 않았다. 캐시에서 돌아오면 다시 잇는다
addEventListener("pagehide", () => { state.es?.close(); hub?.port.postMessage({ bye: true }); saveDraft(true); });
addEventListener("pageshow", (ev) => { if (ev.persisted) connect(state.sid); });

function defaultSession() {
  const fromHash = decodeURIComponent((location.hash.match(/#s=([^&]+)/) || [])[1] || "");
  if (fromHash && known(fromHash)) return fromHash;
  const list = threads("activity"); // 목록 정렬과 상관없이 지금 가장 바쁜(입력 필요 > 최근) 대화를 연다
  return list.length ? list[0][0].id : null;
}
// 입력을 기다리는 세션을 맨 위로, 끝난 세션을 맨 아래로
const SESS_RANK = { input: 0, working: 1, idle: 1, ended: 2 };
function sortedSessions() {
  return [...state.sessions.values()].sort((a, b) => (SESS_RANK[a.status] ?? 1) - (SESS_RANK[b.status] ?? 1) || b.lastT - a.lastT);
}
// 이어진 대화(/clear·fork·핸드온)는 prev 를 따라 올라간 뿌리가 같다. 사슬은 몇 주씩 길어질 수 있어 깊이를 자르지 않고,
// 고리는 지나온 세션을 기억해 멈춘다
function rootOf(id) {
  const seen = new Set([id]);
  let cur = id;
  for (;;) {
    const p = state.sessions.get(cur)?.prev;
    if (!p || !state.sessions.has(p) || seen.has(p)) return cur;
    seen.add(p);
    cur = p;
  }
}
// 목록의 한 줄 = 뿌리가 같은 세션들. 맨 앞이 대표(입력 필요 > 최근)다.
// 끝났는데 입력도 그림도 없는 세션은 빼되 지금 보는 세션은 남긴다.
// 줄 순서(사용자가 「정렬」 에서 고름): activity 는 대표 순서 그대로(입력 필요 위, 끝난 것 아래, 최근 활동 순),
// start 는 뿌리 대화가 늦게 시작한 줄부터(활동·상태로 자리를 바꾸지 않는다), name 은 대표 이름 가나다순
function threads(order = sessSort()) {
  const by = new Map();
  for (const s of sortedSessions()) {
    if (s.empty && s.id !== state.sid) continue;
    const r = rootOf(s.id);
    if (!by.has(r)) by.set(r, []);
    by.get(r).push(s);
  }
  const list = [...by.values()];
  const start = (t) => state.sessions.get(rootOf(t[0].id))?.startedAt || 0;
  if (order === "start") list.sort((a, b) => start(b) - start(a));
  else if (order === "name") list.sort((a, b) => sessName(a[0]).localeCompare(sessName(b[0]), "ko") || start(b) - start(a));
  return list;
}
const SORTS = { start: "시작순", activity: "활동순", name: "이름순" };
const sessSort = () => { const v = store.get("atv.sessSort"); return Object.hasOwn(SORTS, v) ? v : "start"; };
const hideEnded = () => store.get("atv.hideEnded") === "1";
// 모두 끝났고 마지막 활동이 하루 넘게 지난 줄은 그 묶음 아래의 접힌 「지난 세션」 으로 보낸다
const PAST_MS = 86_400_000;
const allEnded = (t) => t.every((s) => s.status === "ended");
const threadLast = (t) => Math.max(...t.map((s) => s.lastT || 0)); // 줄의 대화 가운데 가장 최근 활동(대표가 아닐 수 있다)
const isPast = (t, now) => allEnded(t) && now - threadLast(t) > PAST_MS;
// 한 줄 안의 대화들을 시작 순서로(맨 위 ◀ ▶). withEmpty 면 목록에서 숨긴 빈 대화도 넣는다(줄을 지울 때)
function threadOf(id, withEmpty = false) {
  const root = rootOf(id);
  return [...state.sessions.values()].filter((s) => (withEmpty || !s.empty || s.id === state.sid) && rootOf(s.id) === root).sort((a, b) => a.startedAt - b.startedAt);
}

// what: "all"(기본)·"view"(세션 목록을 뺀 화면)·"list"(세션 목록만). 한 프레임에 모아 한 번 그린다
// 반짝임(작업 중·입력 필요 글자, 계획 「지금」 줄): 글자를 한 벌 더 겹치고(빛 색) 그 위를 띠 모양 가림막이 지나가게 한다.
// transform 만 움직여 합성 단계에서 돌므로 주 스레드가 매 프레임 다시 그리지 않는다(background-position 을 움직이던
// 전 방식은 쉴 때도 한 코어의 4분의 1쯤을 썼다). 보일지는 CSS 가 정한다(움직임 줄이기면 숨김).
// 위상은 문서 시계에 맞춘다. 목록·「지금」 줄을 다시 만들어도 빛이 처음부터 다시 시작하지 않는다
const SHINE_MS = 2400;
function addShine(host) {
  const win = el("span", "shine"), copy = el("span");
  copy.append(...[...host.childNodes].map((n) => n.cloneNode(true)));
  win.setAttribute("aria-hidden", "true");
  win.append(copy);
  win.style.animationDelay = copy.style.animationDelay = `${-((document.timeline.currentTime ?? performance.now()) % SHINE_MS)}ms`;
  host.append(win);
  return host;
}

function queueRender(what = "all") {
  if (what !== "view") state.dirtyList = true;
  if (what !== "list") state.dirtyView = true;
  if (state.renderQueued) return;
  state.renderQueued = true;
  requestAnimationFrame(() => {
    const list = state.dirtyList, view = state.dirtyView;
    state.renderQueued = state.dirtyList = state.dirtyView = false;
    render({ list, view });
  });
}

// ---- 계산 ----
function stepStats(scene, id, now) {
  const st = own(scene.items, id);
  let files = 0, cmds = 0, fails = 0;
  const from = st?.bornT || 0;
  for (const e of scene.timeline) if (e.type === "fact" && e.f === "edit" && e.step === id && !(e.t < from)) files++;
  for (const r of Object.values(scene.runs)) if (r.step === id && !(r.start < from)) { cmds++; if (r.state === "fail") fails++; }
  const elapsed = st && st.startT ? (st.endT || now) - st.startT : null;
  return { files, cmds, fails, elapsed };
}
const statsText = (x) => `${fmtMin(x.elapsed)} · 파일 ${x.files} · 명령 ${x.cmds}${x.fails ? `(실패 ${x.fails})` : ""}`;
// 날짜가 다르면 날짜도(찾기 결과는 며칠에 걸친다)
const fmtWhen = (t, now) => (new Date(t).toDateString() === new Date(now).toDateString() ? fmtClock(t) : new Date(t).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }));

// 주의 띠: 입력 필요·승인 대기 → 막힘 → 실패
const BAND_RANK = { input: 0, wait: 0, blocked: 1, fail: 2 };
function bandItems(scene) {
  const out = [];
  // 끝난 세션의 승인 대기·막힘은 더 할 수 있는 일이 없으므로 띄우지 않는다(실패는 남긴다)
  const live = scene.sess.status !== "ended";
  if (scene.sess.status === "input") {
    const last = [...scene.timeline].reverse().find((e) => e.type === "fact" && e.f === "notify");
    out.push({ kind: "input", ico: "?", text: `입력 필요${last && last.text ? ": " + last.text : ""}` });
  }
  // 끝난 묶음 안의 실패(아니라고 지운 후보 따위)는 지난 일이라 띄우지 않는다
  const groups = groupSummary(scene);
  for (const it of Object.values(scene.items)) {
    if (it.kind === "edge" || (it.kind !== "step" && it.status === "fail" && inFinishedGroup(scene, groups, it.id))) continue;
    const name = it.kind === "step" ? it.title : it.label || it.id;
    if (it.status === "wait" && !it.answered) { if (live) out.push({ kind: "wait", ico: ST_ICO.wait, text: `승인 대기: ${name}`, id: it.id, step: it.kind === "step", ord: it.ord }); }
    else if (it.status === "blocked") { if (live) out.push({ kind: "blocked", ico: ST_ICO.blocked, text: `막힘: ${name}${it.note ? " · " + it.note : ""}`, id: it.id, step: it.kind === "step", ord: it.ord }); }
    else if (it.status === "fail") out.push({ kind: "fail", ico: ST_ICO.fail, text: `실패: ${name}`, id: it.id, step: it.kind === "step", ord: it.ord });
  }
  return out.sort((a, b) => BAND_RANK[a.kind] - BAND_RANK[b.kind] || (b.ord || 0) - (a.ord || 0));
}

// ---- 그리기 ----
function render({ list = true, view = true } = {}) {
  const scene = viewScene(), now = viewNow();
  if (list) renderSessions(now);
  if (!view) { placeComposer(); return; } // 목록을 다시 만들면 세션 줄에 붙은 보내기 창의 자리도 다시 맞춘다
  renderTop(scene, now);
  renderPlan(scene, now);
  renderDocs();
  if (docView) $("dv-replay").hidden = !state.replay;
  renderTimeline(scene, now);
  renderReplay();
  $("auto-place").hidden = !(canWrite() && !state.replay && !state.replayLoading && Object.values(scene.items).some((p) => p.pos)); // 옮긴 도형이 있을 때만
  renderBasket();
  const hasParts = Object.values(scene.items).some((it) => it.kind !== "step");
  $("empty").hidden = hasParts;
  renderStale(scene, hasParts, now);
  if (!ONLY_TL && !ONLY_DOC) renderTalk(scene);
  $("empty").textContent = `아직 그림이 없습니다. ${agentName(state.sessions.get(state.sid))} 가 draw 로 그리면 여기에 나타납니다.`;
  applyFocus(false);
  if (!ONLY_TL && !talkOn()) canvas.render(scene).then(() => {
    for (const p of $("canvas").querySelectorAll(".part[data-id]")) markSend(p, "상자");
    if (state.focus?.part) applyFocus(true); else followNow(); // 찾기로 고른 부품이 있으면 따라가기보다 앞선다
    placeComposer();
  }).catch((e) => console.error("그림 실패", e));
  else placeComposer();
  markSeen();
}

// ---- 가운데 칸: 그림 | 판서(39) ----
// 판서는 explain 도구가 결론마다 한 장씩 보내 쌓인 장들이다(lib/scene.js evalExplain, 그리기는 web/talk.js).
// 어느 쪽을 보는지는 이 브라우저에 하나로 기억한다. 끝 장을 보는 중이면 새 장으로 넘어간다(사용자 결정 2026-12-01).
// 앞 장이나 그림을 보는 중이면 그대로 두고 ▶ 나 「판서」 탭에 점을 붙인다(2026-11-23). 본 때는 장마다 이 브라우저에 둔다
const talkOn = () => store.get("atv.center") === "talk";
let talkSeen = {}, talkSig = "";
const talkPages = (scene) => Object.values(scene.explains || {}).sort((a, b) => a.ord - b.ord);
const TALK_ASK = "지금 작업의 핵심을 판서(explain 도구)로 한 장 그려 주세요.";
// 판서를 보는 동안 그림은 그리지 않으므로(render), 그림으로 돌아올 때 처음부터 다시 잰다
function setCenter(which, focus = false) {
  if (which === "canvas" && talkOn()) canvas.invalidate();
  // 띠 「보기」·찾기로 고른 그림 부품에 아직 가지 못했어도(배치를 재는 중) 사용자가 판서를 고르면 그 이동은 버린다.
  // 남겨 두면 다음 그리기에서 applyFocus 가 그림으로 되돌려 판서 탭이 한 번 먹히지 않았다
  if (which === "talk" && state.focus?.part) state.focus = null;
  store.set("atv.center", which);
  queueRender("view");
  if (focus) $(which === "talk" ? "tab-talk" : "tab-canvas").focus();
}
// 그림 부품으로 가야 할 때(띠 「보기」·찾기) 판서를 보고 있으면 그림으로 돌린다. 돌렸으면 참(그림을 다시 그린 뒤에 가야 한다)
function showCanvas() {
  if (!talkOn()) return false;
  canvas.invalidate();
  store.set("atv.center", "canvas");
  renderTalk(viewScene());
  return true;
}
// 보일 장: 끝 장을 보고 있었으면 (지금의) 끝 장, 아니면 보던 장. 처음이면 지금 작업의 마지막 장, 없으면 끝 장
function talkShown(scene, pages) {
  if (!pages.length) return null;
  if (state.talkTail) return pages.at(-1);
  return pages.find((p) => p.key === state.talkKey) || pagesOfTask(scene, explainKey(scene)).at(-1) || pages.at(-1);
}
function renderTalk(scene) {
  const on = talkOn(), pages = talkPages(scene);
  $("canvas-wrap").classList.toggle("talk-on", on);
  $("talk-view").hidden = !on;
  for (const [id, sel] of [["tab-canvas", !on], ["tab-talk", on]]) { $(id).setAttribute("aria-selected", String(sel)); $(id).tabIndex = sel ? 0 : -1; }
  $("talk-n").textContent = pages.length ? ` ${pages.length}` : "";
  const shown = on ? talkShown(scene, pages) : null;
  if (shown && !state.replay) {
    state.talkKey = shown.key;
    state.talkTail = shown === pages.at(-1);
    // 본 때는 판서가 보일 때만(창이 숨거나 문서가 덮으면 아님) 적고, 다른 탭이 적은 값과 합친다
    if ((talkSeen[shown.key] || 0) < shown.t && document.visibilityState === "visible" && !docView) {
      talkSeen = { ...store.json(`atv.talkSeen.${state.sid}`, {}), ...talkSeen, [shown.key]: shown.t };
      store.set(`atv.talkSeen.${state.sid}`, JSON.stringify(talkSeen));
    }
  }
  const unseen = (p) => !state.replay && (talkSeen[p.key] || 0) < p.t;
  $("talk-dot").hidden = on || !pages.some(unseen);
  $("tab-talk").title = !on && pages.some(unseen) ? "판서: 아직 보지 않은 장이 있습니다" : "판서: 결론이 날 때마다 에이전트가 핵심을 한 장으로 정리합니다";
  if (!on) { talkSig = ""; return; } // 돌아오면 다시 그린다
  const i = shown ? pages.indexOf(shown) : -1;
  $("tv-no").textContent = pages.length ? `${i + 1} / ${pages.length}` : "";
  $("tv-prev").disabled = i <= 0;
  $("tv-next").disabled = i < 0 || i >= pages.length - 1;
  $("tv-next-dot").hidden = !pages.slice(i + 1).some(unseen);
  $("tv-prev-dot").hidden = !pages.slice(0, Math.max(0, i)).some(unseen); // 앞에 안 본 장이나 바뀐 장이 있는 경우
  $("tv-task").textContent = !shown ? "" : pageTaskTitle(scene, shown) ? `작업: ${pageTaskTitle(scene, shown)}` : "이 대화";
  // 「판서 부탁」: 지금 작업의 장이 없을 때(재생 중·쓰기 열쇠 없음·끝난 대화는 뺀다)
  const sess = state.sessions.get(state.sid), askable = sendable() && !!sess && sess.status !== "ended";
  const curKey = explainKey(scene), hasCur = pagesOfTask(scene, curKey).length > 0;
  if (hasCur && !state.replay && state.talkAsked === `${state.sid}|${curKey}`) state.talkAsked = null; // 부탁한 장이 왔다
  // 이 작업에 이미 부탁했으면(보내는 중 포함) 장이 올 때까지 단추를 끈다(같은 지시를 거듭 보내지 않게)
  const asked = state.talkAsked === `${state.sid}|${curKey}`;
  $("tv-ask").hidden = !askable || !pages.length || hasCur;
  $("tv-empty").hidden = !!pages.length;
  $("tv-ask-empty").hidden = !askable;
  for (const id of ["tv-ask", "tv-ask-empty"]) {
    $(id).disabled = asked;
    $(id).textContent = asked ? "부탁함" : "판서 부탁";
  }
  $("talk-svg").toggleAttribute("hidden", !shown); // svg 요소에는 hidden 속성 값(프로퍼티)이 없다
  if (!shown) { talkSig = ""; return; }
  // 같은 장을 다시 그리지 않는다(테마가 바뀌면 다시 그린다). 글 폭을 재므로 글꼴을 받은 뒤에 그린다
  const dark = theme() === "dark", sig = `${state.sid}|${shown.key}|${shown.t}|${shown.ord}|${dark}`;
  if (sig === talkSig) return;
  talkSig = sig;
  fontReady().then(() => {
    if (talkSig !== sig) return;
    if (talkOn()) drawTalk($("talk-svg"), shown, dark);
    else talkSig = ""; // 글꼴을 받는 사이 그림으로 돌아갔다: 다음에 다시 그린다
  });
}
function stepTalk(d) {
  const scene = viewScene(), pages = talkPages(scene), i = pages.indexOf(talkShown(scene, pages));
  const next = pages[i + d];
  if (!next) return;
  state.talkKey = next.key;
  state.talkTail = next.key === talkPages(state.scene).at(-1)?.key; // 재생에서 넘긴 장도 실시간의 끝 장인지로 본다
  // 끝 장에 닿아 누른 단추가 꺼지면 초점이 문서 밖으로 빠지므로 판서 칸으로 옮긴다
  const btn = document.activeElement;
  queueRender("view");
  requestAnimationFrame(() => requestAnimationFrame(() => { if ((btn?.id === "tv-prev" || btn?.id === "tv-next") && btn.disabled) $("tv-scroll").focus(); }));
}
async function askTalk() {
  const scene = viewScene(), mark = `${state.sid}|${explainKey(scene)}`;
  if (!sendable() || state.talkAsked === mark) return;
  state.talkAsked = mark;
  queueRender("view");
  const out = await boardOp({ op: "send", sid: state.sid, kind: "instruction", text: TALK_ASK, target: null, cid: newCid() });
  if (out.ok) toast("판서를 부탁했습니다");
  else if (state.talkAsked === mark) { state.talkAsked = null; queueRender("view"); } // 못 보냈으면 다시 누를 수 있게
}
$("tab-canvas").addEventListener("click", () => setCenter("canvas"));
$("tab-talk").addEventListener("click", () => setCenter("talk"));
$("center-tabs").addEventListener("keydown", (ev) => {
  if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
  ev.preventDefault();
  setCenter(talkOn() ? "canvas" : "talk", true);
});
$("tv-prev").addEventListener("click", () => stepTalk(-1));
$("tv-next").addEventListener("click", () => stepTalk(1));
$("tv-scroll").addEventListener("keydown", (ev) => {
  if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") { ev.preventDefault(); stepTalk(ev.key === "ArrowLeft" ? -1 : 1); }
});
$("tv-ask").addEventListener("click", askTalk);
$("tv-ask-empty").addEventListener("click", askTalk);

// 그림이 지금 작업(새 단계 묶음)보다 먼저 그린 것이면 그림 위 막대에 알린다.
// 같은 메시지의 draw 가 올 틈(DRAW_SLACK)은 기다렸다가 보인다. 그사이 다른 사건이 없어도 보이게 그때 한 번 다시 본다
let staleTimer = 0;
function renderStale(scene, hasParts, now) {
  const v = scene.view, el = $("stale");
  clearTimeout(staleTimer);
  const on = hasParts && drawingStale(v);
  const wait = on ? v.taskT + DRAW_SLACK - now : 0;
  el.hidden = !on || wait > 0;
  if (on && wait > 0 && !state.replay) {
    staleTimer = setTimeout(() => { const sc = viewScene(); renderStale(sc, Object.values(sc.items).some((it) => it.kind !== "step"), viewNow()); }, wait + 50);
  }
  if (el.hidden) return;
  const at = v.shapeT ?? v.drawT; // 그림의 내용을 마지막으로 바꾼 때
  const d = new Date(at), day = at && d.toDateString() !== new Date(now).toDateString() ? `${d.getMonth() + 1}/${d.getDate()} ` : "";
  el.lastElementChild.textContent = "지난 작업 때 그린 그림" + (at ? ` · ${day}${pad2(d.getHours())}:${pad2(d.getMinutes())}` : "");
}

// 세션 목록: 프로젝트가 있으면 프로젝트별로(최근에 움직인 프로젝트 먼저, 빈 프로젝트도 보인다), 프로젝트 없는 세션은
// 「프로젝트 없음」, 끝난 프로젝트는 맨 아래 「끝난 프로젝트」 에 접어 둔다. 프로젝트 이름을 누르면 그 묶음을 펴고 접는다.
// 진행 중인 줄에는 지금 단계 한 줄과, 결정 대기·막힘이 있으면 그 글 한 줄(눌러서 펼침)을 붙여 프로젝트의 진행을 목록에서 본다.
// 세션 줄을 끌어 프로젝트(머리나 그 아래 줄 어디든)에 놓으면 그 줄의 대화 전체가 옮겨 간다. 키보드는 줄의 「⋯」 메뉴로 한다
const gfold = new Set(Array.isArray(store.json("atv.gfold", [])) ? store.json("atv.gfold", []) : []);
const DRAG_TYPE = "text/x-atv-sid";
const canWrite = () => !!store.get("atv.w");
// 상자·단계에서 보내기 창을 열 수 있는가(재생 중·쓰기 열쇠 없음이면 아니다)
const sendable = () => canWrite() && !state.replay && !!state.sid;
// 열 수 있을 때만 화면 읽기 프로그램에 Enter 동작을 알린다
function markSend(e, what) {
  if (sendable()) { e.setAttribute("aria-keyshortcuts", "Enter"); e.setAttribute("aria-description", `Enter: 이 ${what}에 대해 보내기`); }
  else { e.removeAttribute("aria-keyshortcuts"); e.removeAttribute("aria-description"); }
}
// 세션 목록의 한 줄. 진행 중인 줄은 카드(.srow.card): 제목, 상태·시각·폴더·브랜치, 단계 진척과 지금 단계, 이번 차례 활동,
// 결정 대기·막힘(눌러서 펼침), 마지막 요청·답(눌러서 펼침). 끝난 줄은 제목과 상태 줄만 둔다.
// 카드 안의 펼치기는 줄 단추 밖의 따로 된 단추다(단추 안에 단추를 두지 않는다. 마우스를 올리지 않아도 키보드로 연다)
function sessRow(thread, now) {
  const s = thread[0], mine = thread.some((x) => x.id === state.sid), live = s.status !== "ended";
  const row = el("div", "srow" + (live ? ` card ${s.status}` : "") + (mine ? " sel" : ""));
  const b = el("button", "sess" + (mine ? " sel" : "") + (s.status === "ended" ? " ended" : "") + (s.status === "input" || s.status === "working" ? ` ${s.status}` : ""));
  b.type = "button";
  if (mine) b.setAttribute("aria-current", "true");
  const r1 = el("div", "row1");
  r1.append(el("span", `sico ${s.status}`, SESS_ICO[s.status] || "○"), el("span", "txt", sessName(s)));
  const more = thread.length > 1 ? ` · 대화 ${thread.length}` : "";
  // 둘째 줄 맨 앞의 로고가 받는 쪽이다. 화면 읽기 프로그램에는 이름으로 읽힌다
  const logo = icon(agentLogo(s), "logo");
  logo.removeAttribute("aria-hidden");
  logo.setAttribute("role", "img");
  logo.setAttribute("aria-label", agentName(s));
  const r2 = el("div", "row2 txt");
  // 상태 글자는 따로 감싸 작업 중·입력 필요면 빛이 지나가게 한다(CSS .stw)
  const stw = el("span", `stw ${s.status}`, SESS_KO[s.status] || s.status);
  if (s.status === "working" || s.status === "input") addShine(stw);
  // 이어받기 문구로 받은 키(이어진 대화 가운데 하나라도): 「← 키」
  const key = thread.map((x) => x.key).find(Boolean);
  r2.append(logo, stw, ` · ${fmtAgo(s.lastT, now)} · ${base(s.cwd) || "폴더 모름"}`);
  if (live && s.branch) r2.append(" ", el("span", "rbr", `⎇ ${s.branch}`));
  r2.append(`${more}${key ? ` · ← ${key}` : ""}`);
  if (!live) r2.append(`${s.agents ? ` · 에이전트 ${s.agents}` : ""}${(s.llms || []).map(([n, c]) => ` · ${n} ${c}`).join("")}`);
  b.title = `${sessName(s)}${firstInput(s)}\n${agentName(s)} · ${SESS_KO[s.status] || s.status} · ${s.cwd}${more && "\n이어진 대화(/clear·이어받기 문구)를 한 줄로 모았습니다. 맨 위 ◀ ▶ 로 앞뒤 대화를 봅니다"}`;
  b.append(r1, r2);
  if (live) {
    // 단계 진척(끝난 단계/전체)과 지금 단계
    const [done, total] = s.steps || [0, 0];
    if (total) {
      const p = el("div", "rprog");
      const bar = el("span", "rbar");
      const fill = el("i");
      fill.style.width = `${Math.round((done / total) * 100)}%`;
      bar.append(fill);
      p.append(bar, el("b", "", `${done}/${total}`), el("span", "rnow", s.cur ? `지금: ${s.cur.title}` : done === total ? "모두 끝" : ""));
      b.append(p);
    }
    // 이번 차례(마지막 사용자 입력 뒤): 고친 파일, 명령(실패), 도는 에이전트·다른 LLM. 없는 것은 빼고, 다 없으면 줄을 두지 않는다
    const t = s.turn || {};
    // 실패를 맨 앞에 둔다(줄이 넘쳐 말줄임이 돼도 보이게)
    const act = [t.files ? `파일 ${t.files}` : "", t.cmds ? `명령 ${t.cmds}` : "", s.agents ? `에이전트 ${s.agents}` : "", ...(s.llms || []).map(([n, c]) => `${n} ${c}`)].filter(Boolean);
    if (act.length || t.fails) {
      const a = el("div", "ract", "이번 차례 · ");
      if (t.fails) a.append(el("span", "rfail", `실패 ${t.fails}${t.failName ? `: ${t.failName}` : ""}`), act.length ? " · " : "");
      a.append(act.join(" · "));
      a.title = `${t.fails ? `실패 ${t.fails}${t.failName ? `: ${t.failName}` : ""} · ` : ""}${act.join(" · ")}`;
      b.append(a);
    }
  }
  b.addEventListener("click", () => { if (s.id !== state.sid) connect(s.id); }); // 앞 대화를 보는 중이어도 줄이 보이는 대화로 간다
  const menu = el("button", "mini smenu", "⋯");
  menu.type = "button";
  b.dataset.sid = menu.dataset.sid = s.id;
  menu.setAttribute("aria-haspopup", "menu");
  menu.setAttribute("aria-label", `${sessName(s)}: 메시지·프로젝트·지우기`);
  if (canWrite()) {
    b.draggable = true;
    b.addEventListener("dragstart", (ev) => {
      state.dragging = s.id;
      ev.dataTransfer.setData(DRAG_TYPE, s.id);
      ev.dataTransfer.effectAllowed = "move";
      document.body.classList.add("dragging");
    });
    b.addEventListener("dragend", endDrag);
    menu.title = "메시지 보내기·프로젝트로 옮기기·지우기";
    menu.addEventListener("click", () => openGroupMenu(s.id, menu));
  } else {
    menu.disabled = true;
    menu.title = $("nokey").title;
  }
  row.append(b, menu);
  if (!live) return row;
  // 펼치는 단추: 한 줄로 접혀 있다가 누르면(Enter 도) 펼친다. 펼침은 대화마다 기억한다(목록을 다시 그려도 남는다)
  const opener = (cls, set, fill) => {
    const open = set.has(s.id);
    const h = el("button", `${cls}${open ? " open" : ""}`);
    h.type = "button";
    h.dataset.sid = s.id;
    h.setAttribute("aria-expanded", String(open));
    h.title = open ? "눌러서 접기" : "눌러서 전체 보기";
    fill(h, open);
    h.addEventListener("click", () => { if (!set.delete(s.id)) set.add(s.id); queueRender("list"); });
    row.append(h);
  };
  // 결정 대기·막힘: 에이전트가 기다리며 남긴 글
  if (s.hold) opener(`holdline ${s.hold.kind}`, holdOpen, (h) => {
    h.append(el("span", "hk", `${ST_ICO[s.hold.kind]} ${s.hold.kind === "wait" ? "결정 대기" : "막힘"}`), ` ${s.hold.text}`);
  });
  // 마지막 요청·답: 쉬는 대화가 무엇을 하다 멈췄는지
  const t = s.turn || {};
  if (t.ask || t.ans) opener("moreline", moreOpen, (h, open) => {
    if (!open) { h.append(el("span", "hk", "▸ 마지막 요청·답")); return; }
    h.append(el("span", "hk", "▾ 마지막 요청·답"));
    if (t.ask) h.append(el("span", "mlab", "요청"), el("span", "mtxt", t.ask));
    if (t.ans) h.append(el("span", "mlab", "답"), el("span", "mtxt", t.ans));
  });
  return row;
}
const holdOpen = new Set(), moreOpen = new Set(); // 결정 대기·막힘 줄, 마지막 요청·답을 펼친 대화
function endDrag() {
  if (!state.dragging) return;
  state.dragging = null;
  document.body.classList.remove("dragging", "pdragging");
  for (const x of document.querySelectorAll(".gsec.drop, .gsec.drop-before, .gsec.drop-after")) x.classList.remove("drop", "drop-before", "drop-after");
  queueRender();
}
// 프로젝트 순서: 화면에 보이는 같은 쪽(진행 중·끝남) 프로젝트 순서에서 pid 를 target 앞(뒤)으로 옮겨 서버에 남긴다
const PROJ_DRAG = "text/x-atv-pid";
function moveProject(pid, target, after) {
  const projs = state.projects.projects, done = (p) => !!projs[p]?.done;
  const list = [...$("sess-body").querySelectorAll(".gsec[data-pid]")].map((s) => s.dataset.pid).filter((p) => p !== pid && done(p) === done(pid));
  const at = list.indexOf(target);
  if (at < 0 || pid === target) return;
  list.splice(after ? at + 1 : at, 0, pid);
  boardOp({ op: "proj-order", pids: list });
}
function projDropZone(sec, pid) {
  const side = (ev) => ev.clientY > sec.getBoundingClientRect().top + sec.querySelector(".ghead").offsetHeight / 2;
  const projs = () => state.projects.projects;
  sec.addEventListener("dragover", (ev) => {
    // 같은 쪽(진행 중·끝남) 프로젝트 사이에서만 옮긴다. 다른 쪽이면 놓기를 받지 않아 금지 표시가 된다
    if (!ev.dataTransfer.types.includes(PROJ_DRAG) || state.dragging === pid || !!projs()[state.dragging]?.done !== !!projs()[pid]?.done) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "move";
    const after = side(ev);
    sec.classList.toggle("drop-after", after);
    sec.classList.toggle("drop-before", !after);
  });
  sec.addEventListener("dragleave", (ev) => { if (!sec.contains(ev.relatedTarget)) sec.classList.remove("drop-before", "drop-after"); });
  sec.addEventListener("drop", (ev) => {
    const from = ev.dataTransfer.getData(PROJ_DRAG);
    if (!from) return; // 세션 줄 놓기는 dropZone 이 받는다
    ev.preventDefault();
    ev.stopImmediatePropagation();
    const after = side(ev);
    endDrag();
    moveProject(from, pid, after);
  });
}
// 프로젝트 하나(머리 + 줄들)가 끌어 놓을 자리다. pid "" 은 「프로젝트 없음」(놓으면 프로젝트에서 뺀다)
function dropZone(sec, pid) {
  sec.addEventListener("dragover", (ev) => {
    if (!ev.dataTransfer.types.includes(DRAG_TYPE)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "move";
    sec.classList.add("drop");
  });
  sec.addEventListener("dragleave", (ev) => { if (!sec.contains(ev.relatedTarget)) sec.classList.remove("drop"); });
  sec.addEventListener("drop", (ev) => {
    ev.preventDefault();
    const sid = ev.dataTransfer.getData(DRAG_TYPE);
    endDrag();
    if (sid && state.sessions.has(sid)) moveThread(sid, pid || null);
  });
}
// 프로젝트 머리: 접기, 이름(누르면 펴고 접기), ⋯ 메뉴(이름·끝·지우기). pid "" 은 「프로젝트 없음」(프로젝트와 다른 흐린 색)
function projHead(p, count) {
  const head = el("div", "ghead"), folded = gfold.has(p);
  const fold = el("button", "gtog", folded ? "▸" : "▾");
  fold.type = "button";
  fold.dataset.pid = p;
  fold.title = folded ? "펴기" : "접기";
  fold.setAttribute("aria-expanded", String(!folded));
  fold.addEventListener("click", () => {
    if (gfold.has(p)) gfold.delete(p); else gfold.add(p);
    store.set("atv.gfold", JSON.stringify([...gfold]));
    queueRender();
  });
  head.append(fold);
  if (!p) {
    head.append(el("span", "gfold none", `프로젝트 없음 · ${count}`));
    return head;
  }
  const pr = state.projects.projects[p];
  const name = el("button", "gfold", `${pr.name} · ${count}`);
  name.type = "button";
  name.dataset.pid = p;
  name.title = `${pr.name}${pr.purpose ? `\n${pr.purpose}` : ""}\n눌러서 묶음 펴기·접기`;
  name.setAttribute("aria-expanded", String(!folded));
  name.addEventListener("click", () => fold.click());
  head.append(name);
  if (canWrite()) {
    // 이름을 끌어 다른 프로젝트의 위·아래에 놓으면 순서를 바꾼다
    name.draggable = true;
    name.addEventListener("dragstart", (ev) => {
      state.dragging = p;
      ev.dataTransfer.setData(PROJ_DRAG, p);
      ev.dataTransfer.effectAllowed = "move";
      document.body.classList.add("pdragging");
    });
    name.addEventListener("dragend", endDrag);
    const menu = el("button", "mini pmenu", "⋯");
    menu.type = "button";
    menu.dataset.pid = p;
    menu.setAttribute("aria-haspopup", "menu");
    menu.setAttribute("aria-label", `${pr.name}: 이름·순서·끝·지우기`);
    menu.addEventListener("click", () => openProjectMenu(p, menu));
    head.append(menu);
  }
  return head;
}
// total: 끝난 세션 숨기기 전의 줄 수. 머리의 수와 「끌어 놓으세요」 안내는 숨긴 줄까지 센다
function projSection(p, members, now, total = members.length) {
  const sec = el("div", "gsec");
  if (p) { sec.dataset.pid = p; projDropZone(sec, p); }
  sec.append(projHead(p, total));
  if (!gfold.has(p)) {
    sec.append(...sectionRows(p, members, now));
    if (!total) sec.append(el("div", "gempty", p ? "세션 줄을 여기로 끌어 놓으세요" : "여기로 끌어 놓으면 프로젝트에서 뺍니다"));
  }
  dropZone(sec, p);
  return sec;
}
// 묶음(프로젝트, 프로젝트 없음은 "") 하나의 줄들: 지금 줄, 그 아래 접힌 「지난 세션 · N」. 펼침은 묶음마다 기억한다.
// 지난 세션 판정은 재생 중에도 지금 시각으로 한다(재생 시각으로 하면 줄이 접힘 밖으로 나온다)
function sectionRows(key, list, now) {
  const real = Date.now();
  const recent = list.filter((t) => !isPast(t, real)), past = list.filter((t) => isPast(t, real));
  const out = recent.map((t) => sessRow(t, now));
  if (!past.length) return out;
  const open = new Set(store.json("atv.pastOpen", [])), on = open.has(key);
  const b = el("button", "pastfold", `${on ? "▾" : "▸"} 지난 세션 · ${past.length}`);
  b.type = "button";
  b.dataset.past = key;
  b.setAttribute("aria-expanded", String(on));
  b.title = "끝난 지 하루가 지난 대화입니다. 설정에서 정한 날수가 지나면 휴지통으로 옮깁니다(진행 중인 프로젝트의 대화는 남깁니다)";
  b.addEventListener("click", () => {
    if (on) open.delete(key); else open.add(key);
    store.set("atv.pastOpen", JSON.stringify([...open]));
    queueRender();
  });
  // 머리줄: 접기 단추와 ⋯(마우스를 올리면 보임) 「지난 세션 모두 지우기」
  const head = el("div", "ghead pasthead");
  head.append(b);
  if (canWrite()) {
    const menu = el("button", "mini pmenu", "⋯");
    menu.type = "button";
    menu.dataset.past = key;
    menu.setAttribute("aria-haspopup", "menu");
    menu.setAttribute("aria-label", "지난 세션: 모두 지우기");
    menu.addEventListener("click", () => openPastMenu(key, past, menu));
    head.append(menu);
  }
  out.push(head);
  // 접혀 있어도 지금 보는 줄은 단추 아래에 보인다(자리를 옮기지 않고 어느 줄을 보는지 알 수 있게)
  const shown = on ? past : past.filter((t) => t.some((x) => x.id === state.sid));
  out.push(...shown.map((t) => sessRow(t, now)));
  return out;
}
function renderSessions(now) {
  const body = $("sess-body");
  // 이름을 쓰는 중이거나 끄는 중에는 목록을 다시 만들지 않는다(끄는 요소·놓을 자리가 바뀌면 놓기가 사라진다)
  if (body.querySelector("input") || state.dragging) return;
  let list = threads();
  // 끝난 세션 숨기기: 모두 끝난 줄을 뺀다(지금 보는 줄은 남긴다). 숨긴 수는 목록 끝에 알린다
  const before = list;
  if (hideEnded()) list = list.filter((t) => !allEnded(t) || t.some((s) => s.id === state.sid));
  const hidden = before.length - list.length;
  // 줄이 너무 많으면 화면 순서와 상관없이 오래 쉰 줄부터 뺀다
  if (list.length > 80) {
    const keep = new Set([...list].sort((a, b) => threadLast(b) - threadLast(a)).slice(0, 80));
    list = list.filter((t) => keep.has(t));
  }
  const out = [];
  const projs = state.projects.projects, pids = Object.keys(projs);
  if (!pids.length) out.push(...sectionRows("", list, now));
  else {
    const by = new Map([...pids, ""].map((p) => [p, []])), totals = new Map();
    for (const t of list) by.get(projOf(t[0].id) || "").push(t);
    for (const t of before) { const p = projOf(t[0].id) || ""; totals.set(p, (totals.get(p) || 0) + 1); }
    const recent = (p) => Math.max(projs[p].t || 0, ...by.get(p).map(threadLast));
    const sort = sessSort();
    const cmp = sort === "name" ? (a, b) => projs[a].name.localeCompare(projs[b].name, "ko")
      : sort === "start" ? (a, b) => (projs[b].t || 0) - (projs[a].t || 0) : (a, b) => recent(b) - recent(a);
    // 끌어 옮긴 프로젝트(pos)는 그 순서를 지키고, 아직 옮긴 적 없는 프로젝트(새로 만든 것)는 그 위에 정렬 기준대로 둔다
    const placed = (p) => typeof projs[p].pos === "number";
    const order = (done) => {
      const list = pids.filter((p) => !!projs[p].done === done);
      return [...list.filter((p) => !placed(p)).sort(cmp), ...list.filter(placed).sort((a, b) => projs[a].pos - projs[b].pos)];
    };
    for (const p of [...order(false), ""]) out.push(projSection(p, by.get(p), now, totals.get(p) || 0));
    const done = order(true);
    if (done.length) {
      const open = store.get("atv.doneOpen") === "1", head = el("div", "ghead");
      const b = el("button", "gfold dhead", `${open ? "▾" : "▸"} 끝난 프로젝트 · ${done.length}`);
      b.type = "button";
      b.dataset.pid = "-done";
      b.setAttribute("aria-expanded", String(open));
      b.addEventListener("click", () => { store.set("atv.doneOpen", open ? "0" : "1"); queueRender(); });
      head.append(b);
      out.push(head);
      if (open) for (const p of done) out.push(projSection(p, by.get(p), now, totals.get(p) || 0));
    }
  }
  if (!list.length && !hidden) out.push(el("p", "row2 txt", "아직 세션이 없습니다. Claude Code·Codex 세션을 시작하면 여기에 나타납니다."));
  if (hidden) out.push(el("p", "gempty", `끝난 세션 ${hidden}개를 숨겼습니다. 목록 위 정렬 단추에서 다시 보입니다.`));
  // 목록은 사건마다 새로 만든다. 키보드 초점이 목록 안에 있었으면 같은 세션·프로젝트의 같은 단추로 되돌린다
  const act = document.activeElement;
  let keep = null, gone = false;
  if (act && body.contains(act) && act.dataset.sid) {
    keep = `.${["smenu", "holdline", "moreline"].find((c) => act.classList.contains(c)) || "sess"}[data-sid="${CSS.escape(act.dataset.sid)}"]`;
    gone = !state.sessions.has(act.dataset.sid);
  } else if (act && body.contains(act) && act.dataset.past !== undefined) {
    keep = `.pastfold[data-past="${CSS.escape(act.dataset.past)}"]`;
  } else if (act && body.contains(act) && act.dataset.pid !== undefined) {
    keep = `.${["pmenu", "gtog", "gfold"].find((c) => act.classList.contains(c))}[data-pid="${CSS.escape(act.dataset.pid)}"]`;
    gone = !!act.dataset.pid && act.dataset.pid !== "-done" && !isProj(act.dataset.pid);
  }
  body.replaceChildren(...out);
  // 보던 자리에서 목록이 튀지 않게. 그 세션·프로젝트가 지워졌으면 첫 세션 줄로, 끝으로 표시해 접힌 「끝난 프로젝트」 안으로
  // 들어갔으면 그 머리로 옮겨 초점을 잃지 않게 한다
  const folded = !gone && act?.dataset.pid && isProj(act.dataset.pid) && state.projects.projects[act.dataset.pid].done;
  // 줄이 접힌 「지난 세션」 안으로 들어갔으면 그 묶음의 「지난 세션」 단추로
  const past = !gone && act?.dataset.sid && body.querySelector(`.pastfold[data-past="${CSS.escape(projOf(act.dataset.sid) || "")}"]`);
  // 펼치기 단추(결정 대기가 풀려 사라짐 따위)가 없어졌으면 같은 대화의 줄 단추로
  const same = !gone && act?.dataset.sid && body.querySelector(`.sess[data-sid="${CSS.escape(act.dataset.sid)}"]`);
  if (keep) (body.querySelector(keep) || same || (folded ? body.querySelector(".dhead") : past) || body.querySelector(".sess") || $("sess-sort")).focus({ preventScroll: true });
}

// 글자 자리를 잠깐 입력 칸으로 바꾼다(브라우저 prompt 창을 쓰지 않는다). Enter 저장, Esc 취소.
// 닫힌 뒤 초점이 갈 곳이 없으면 back(없으면 anchor)으로 돌려 키보드로 이어 쓸 수 있게 한다
function inlineEdit(anchor, value, save, back = anchor) {
  const input = el("input");
  input.value = value;
  input.maxLength = 80;
  input.setAttribute("aria-label", "새 이름");
  let finished = false;
  const done = (ok) => {
    if (finished) return; // 칸을 떼어 낼 때 생기는 blur 가 한 번 더 부른다
    finished = true;
    input.replaceWith(anchor);
    if (!document.activeElement || document.activeElement === document.body) back?.focus?.();
    const v = input.value.trim();
    if (ok && v && v !== value) save(v);
    queueRender(); // 입력하는 동안 멈춰 둔 세션 목록을 다시 그린다
  };
  // 기본 동작을 막는다: 닫으면서 초점을 단추로 옮기므로, 막지 않으면 같은 Enter 가 그 단추를 한 번 더 누른다
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === "Escape") { ev.preventDefault(); done(ev.key === "Enter"); }
  });
  input.addEventListener("blur", () => done(true), { once: true });
  anchor.replaceWith(input);
  input.focus();
  input.select();
}

function renderTop(scene, now) {
  const sess = scene.sess, cur = currentStep(scene);
  const chip = $("sess-chip");
  chip.className = `chip ${sess.status}`;
  // 세션이 실제로 일하는 동안(실시간)만 계획의 「지금」 줄에 빛이 지나간다. 단계가 진행 중이어도 세션이 쉬면 멈춘다
  $("plan-now").classList.toggle("live", sess.status === "working" && !state.replay && !state.replayLoading);
  chip.textContent = SESS_KO[sess.status] || sess.status;
  let line = "작업 없음";
  if (cur) {
    const st = own(scene.items, cur);
    line = `지금 ${st.title}${st.status !== "doing" ? ` (${ST_KO[st.status]})` : ""} · ${statsText(stepStats(scene, cur, now))}`;
  } else if (Object.values(scene.items).some((it) => it.kind === "step")) line = "진행 중인 단계 없음";
  if (state.replay) line = `재생 중 · ` + line;
  $("headline").textContent = line;
  const stall = $("stall");
  const quiet = now - (sess.lastT || now);
  stall.hidden = !(!state.replay && sess.status === "working" && quiet > STALL_MS);
  stall.textContent = `멈춘 듯 · ${fmtDur(quiet)}째 사건 없음`;

  const band = bandItems(scene), b = $("band");
  b.hidden = bandHidden(band);
  // 1초마다 부르므로 내용이 같으면 다시 만들지 않는다(누르는 사이에 단추가 바뀌면 클릭이 사라진다)
  const bandKey = JSON.stringify([bandUi.open, band.map((x) => [x.kind, x.text, x.id])]);
  if (bandKey !== renderTop.bandKey) {
    renderTop.bandKey = bandKey;
    b.replaceChildren(...bandRows(band));
    if (bandUi.refocus) { bandUi.refocus = false; b.querySelector(".btoggle")?.focus(); }
  }

  const s = state.sessions.get(state.sid);
  const name = s ? sessName(s) : base(scene.meta.cwd) || "";
  if ($("name-form").hidden) $("sess-name").textContent = s ? name : "";
  $("sess-name").title = s?.title && s.title !== name ? `눌러서 이 세션의 이름을 바꿉니다\n첫 입력: ${s.title}` : "눌러서 이 세션의 이름을 바꿉니다";
  $("sess-name").hidden = !s || !$("name-form").hidden;
  $("sess-agent").toggleAttribute("hidden", !s); // svg 에는 hidden 속성(IDL)이 없다
  if (s) { setIcon($("sess-agent"), agentLogo(s)); $("sess-agent").setAttribute("aria-label", agentName(s)); }
  renderThreadNav(s);
  renderProjLink(s);
  $("compose").disabled = !canWrite();
  const who = agentName(state.sessions.get(state.sid));
  setIcon($("compose").querySelector("svg"), agentLogo(state.sessions.get(state.sid)));
  $("compose").querySelector("span").textContent = `${who} 에 보내기`;
  $("compose").title = canWrite() ? `지금 보는 세션 전체에 대해 의견·지시를 써서 ${who} 에 보냅니다. 상자·단계에 대해서는 그 위의 「보내기」 를 누릅니다` : $("nokey").title;
  renderComposer(scene);
  const needs = band.some((x) => x.kind === "input" || x.kind === "wait");
  const prefix = needs ? "● 입력 필요 · " : band.some((x) => x.kind === "blocked") ? "막힘 · " : "";
  document.title = name ? `${prefix}${name} · AnyTaskView` : "AnyTaskView";
}

// 이어진 대화가 둘 이상이면 이름 옆에 ◀ n/m ▶. 그림은 대화마다 따로라 옮기면 그 대화의 화판을 연다
function renderThreadNav(s) {
  const th = s ? threadOf(s.id) : [], at = th.findIndex((x) => x.id === state.sid);
  $("thread-nav").hidden = th.length < 2 || at < 0;
  if ($("thread-nav").hidden) return;
  $("thread-pos").textContent = `대화 ${at + 1}/${th.length}`;
  $("thread-prev").disabled = at === 0;
  $("thread-next").disabled = at === th.length - 1;
}
// 세션 화판의 맨 위: 이 대화의 프로젝트, 없으면 「프로젝트 없음」. 누르면 넣을 곳을 고르는 ⋯ 메뉴(지금 프로젝트에 표시, 「프로젝트 없음」 으로 뺌).
// 쓰기 열쇠가 없으면 고를 수 없으므로 프로젝트가 있을 때만 세션 목록의 그 묶음으로 간다
function renderProjLink(s) {
  const b = $("proj-link"), pid = s && projOf(s.id);
  b.hidden = !s;
  if (!s) return;
  const pr = pid && state.projects.projects[pid];
  b.classList.toggle("none", !pr);
  b.disabled = !pr && !canWrite();
  b.textContent = pr ? `프로젝트 ${pr.name}` : "프로젝트 없음";
  const why = pr ? ` · ${WHY_KO[state.projects.members[s.id]?.why] || ""}` : "";
  b.title = pr && !canWrite() ? `「${pr.name}」 의 대화들을 세션 목록에서 보기${why}` : pr ? `다른 프로젝트로 옮기거나 프로젝트에서 뺍니다${why}` : "이 대화를 넣을 프로젝트를 고릅니다";
  b.dataset.pid = pr ? pid : "";
}
$("proj-link").addEventListener("click", () => {
  const b = $("proj-link");
  if (canWrite() && state.sessions.has(state.sid)) openGroupMenu(state.sid, b);
  else if (b.dataset.pid) showProject(b.dataset.pid);
});

// 찾기에서 프로젝트를 고르면(쓰기 열쇠가 없을 때는 맨 위 단추도) 세션 목록의 그 묶음으로 가서 편다(화면은 그대로). 목록 머리의 이름은 묶음을 펴고 접는다
function showProject(pid) {
  if (!isProj(pid)) return;
  if (gfold.delete(pid)) store.set("atv.gfold", JSON.stringify([...gfold]));
  if (state.projects.projects[pid].done) store.set("atv.doneOpen", "1");
  if (layout.foldLeft) { layout.foldLeft = false; applyLayout(); saveLayout(); }
  queueRender();
  requestAnimationFrame(() => {
    const head = $("sess-body").querySelector(`.gfold[data-pid="${CSS.escape(pid)}"]`);
    head?.scrollIntoView({ block: "nearest" });
    head?.focus({ preventScroll: true });
  });
}

for (const [id, d] of [["thread-prev", -1], ["thread-next", 1]]) {
  $(id).addEventListener("click", () => {
    const th = threadOf(state.sid), to = th[th.findIndex((x) => x.id === state.sid) + d];
    if (to) connect(to.id);
  });
}

// 주의 띠: 항목이 둘 이상이면 첫 줄만 보이고 「외 N개 ▾」 로 편다(화면이 아래로 밀리지 않게).
// 「닫기」 는 지금 항목을 숨기고, 닫을 때 없던 항목이 생기면 다시 보인다(세션마다, 이 탭이 열려 있는 동안)
const bandUi = { open: false, closed: new Map(), refocus: false }; // closed: 세션 id → 닫을 때의 항목 열쇠들
const bandItemKey = (x) => `${x.kind}|${x.id || ""}|${x.text}`;
function bandHidden(band) {
  const closed = bandUi.closed.get(state.sid);
  // 띠에서 빠진 항목은 잊는다: 풀린 뒤 같은 항목이 다시 오면 새 알림으로 보인다.
  // 재생 중이거나 스냅샷을 받기 전의 장면으로는 잊지 않는다
  if (closed && !state.replay && state.snapped) {
    const now = new Set(band.map(bandItemKey));
    for (const k of closed) if (!now.has(k)) closed.delete(k);
    if (!closed.size) bandUi.closed.delete(state.sid);
  }
  return !band.length || (!!closed && band.every((x) => closed.has(bandItemKey(x))));
}
function bandRows(band) {
  const more = band.length - 1, open = bandUi.open && more > 0, max = 8;
  const rows = (open ? band.slice(0, max) : band.slice(0, 1)).map((x, i) => {
    const row = el("div", `bi ${x.kind}`);
    row.append(el("span", "ico", x.ico), el("span", "txt", x.text));
    if (x.id) {
      const go = el("button", "mini", "보기");
      go.type = "button";
      go.addEventListener("click", () => reveal(x.id, x.step));
      row.append(go);
    }
    if (i === 0) {
      const tools = el("span", "btools");
      if (more) {
        const t = el("button", "mini btoggle", open ? "접기 ▴" : `외 ${more}개 ▾`);
        t.type = "button";
        t.setAttribute("aria-expanded", String(open));
        t.addEventListener("click", () => { bandUi.open = !bandUi.open; bandUi.refocus = true; renderTop.bandKey = null; render(); });
        tools.append(t);
      }
      const close = el("button", "mini", "닫기 ×");
      close.type = "button";
      close.title = "지금 알림을 숨깁니다. 새 알림이 오면 다시 보입니다";
      close.addEventListener("click", () => {
        bandUi.closed.set(state.sid, new Set(band.map(bandItemKey)));
        renderTop.bandKey = null;
        render();
        // 숨은 띠에 초점이 남지 않게 맨 위 줄의 누를 수 있는 첫 단추로(보통 「보내기」)
        [$("compose"), ...document.querySelectorAll("#top button")].find((x) => !x.disabled && !x.hidden && x.offsetParent)?.focus();
      });
      tools.append(close);
      row.append(tools);
    }
    return row;
  });
  if (open && band.length > max) rows.push(el("div", "bi", `외 ${band.length - max}개`));
  return rows;
}

// 띠의 「보기」: 단계는 계획에서, 부품은 그림에서 찾아 보여 준다
function reveal(id, isStep) {
  if (isStep) {
    if (layout.foldPlan) { layout.foldPlan = false; applyLayout(); saveLayout(); }
    if (planTab() === "docs") setPlanTab("plan"); // 문서 탭을 보던 중이면 작업 탭으로
    state.planReveal = id; // 접힌 줄 안이어도 그 단계와 위 단계들을 펼쳐 보인다
    render();
    const li = document.querySelector(`#plan-body li[data-id="${CSS.escape(id)}"]`);
    if (li) { li.scrollIntoView({ block: "center", behavior: "smooth" }); li.classList.remove("flash"); void li.offsetWidth; li.classList.add("flash"); }
    return;
  }
  setFollow(false);
  closeDoc(false); // 문서 창이 그림을 덮고 있으면 걷는다
  let p = own(viewScene().items, id);
  for (let i = 0; p && p.kind === "item" && i < 10; i++) p = own(viewScene().items, p.in);
  // 판서를 보고 있었으면 그림을 다시 그린 뒤에 간다(찾기의 그림 부품과 같은 길)
  if (p && showCanvas()) { state.focus = { sid: state.sid, part: p.id }; queueRender("view"); return; }
  if (p) revealPart(p.id);
}


// 계획 칸 위 「도는 에이전트」: 지금 도는 다른 LLM 명령(Codex 등)과 하위 에이전트의 이름표, 걸린 시간. 1초마다 불리므로 바뀔 때만 다시 만든다
const AGENTS_SHOWN = 6;
function renderAgents(scene, now) {
  const box = $("plan-agents"), list = agentsRunning(scene, now), llms = llmRunning(scene, now);
  box.hidden = !list.length && !llms.length;
  const shown = list.slice(0, AGENTS_SHOWN), more = list.length - shown.length;
  const key = JSON.stringify([more, shown.map((a) => [a.id, subInfo(scene, a.id).name]), llms.map((r) => [r.id, r.llm, r.desc, llmSince(r)])]);
  if (key !== renderAgents.key) {
    renderAgents.key = key;
    const keep = document.activeElement?.closest?.("#plan-agents button.atag")?.dataset.agent; // 다시 만든 뒤 같은 이름표로 초점을 되돌린다
    const groups = new Map();
    for (const r of llms) groups.set(r.llm, [...(groups.get(r.llm) || []), r]);
    const tags = [...groups].map(([name, runs]) => {
      const t = el("span", "lltag", runs.length > 1 ? `${name} ${runs.length}` : name);
      t.append(el("span", "dur"));
      t.dataset.start = llmSince(runs[0]); // 여럿이면 가장 오래 도는 것의 시간
      t.title = runs.map((r) => r.desc || r.cmd).join("\n");
      return t;
    });
    box.replaceChildren(...tags, ...(list.length ? [el("span", "alabel", `에이전트 ${list.length}`)] : []),
      ...shown.map((a) => { const b = agentTag(scene, a.id); b.append(el("span", "dur")); return b; }),
      ...(more ? [el("span", "muted", `외 ${more}`)] : []));
    if (keep) box.querySelector(`button.atag[data-agent="${CSS.escape(keep)}"]`)?.focus({ preventScroll: true });
  }
  for (const b of box.querySelectorAll("button.atag")) {
    b.setAttribute("aria-pressed", String(state.tlAgent === b.dataset.agent));
    const a = own(scene.agents || {}, b.dataset.agent), d = b.querySelector(".dur"), text = a?.startT ? fmtDur(now - a.startT) : "";
    if (d.textContent !== text) d.textContent = text;
  }
  for (const t of box.querySelectorAll(".lltag")) {
    const d = t.querySelector(".dur"), text = fmtDur(now - Number(t.dataset.start));
    if (d.textContent !== text) d.textContent = text;
  }
}

// 작업 칸(40): 단계 나무 하나. 위 단계 = 작업, 하위 단계 = 그 작업의 일. 규칙은 둘이다.
// 1) 맨 위층과 지금 작업 안에서 끝난 것은 마지막 둘만 보이고 그 위는 묶음 머리 한 줄로 접힌다. 2) 아래가 있는 줄은 누르면 그 자리에서 펼치고 접는다.
// 지금 단계를 품은 맨 위 단계(지금 작업)는 카드로 감싼다. 앞 대화(prev 를 거슬러 올라간 대화)는 맨 위층 앞에 끝난 줄 하나씩 들어간다
const FOLD_KEEP = 2;
const KEEP_OPEN = new Set(["fail", "blocked", "wait"]); // 끝난 것으로 치지 않아 접히지 않는 상태
// 앞 대화의 단계(펼칠 때 받는다): sid → { sig, steps } | "loading" | "error". 끝난 대화는 바뀌지 않으므로 한 번 받아 둔다
const prevSteps = new Map();
// 지금 대화에서 prev 를 거슬러 올라간 대화(오래된 것부터). fork 로 갈라진 곁가지는 들지 않는다. 단계가 없는 대화는 뺀다
function prevConvs() {
  const out = [], seen = new Set([state.sid]);
  for (let s = state.sessions.get(state.sid); s?.prev && !seen.has(s.prev) && state.sessions.has(s.prev);) {
    seen.add(s.prev);
    s = state.sessions.get(s.prev);
    if (s.steps?.[1] > 0) out.unshift(s);
  }
  return out;
}
// 받기에 실패해도 받아 둔 값(error)으로 친다(실패 → 다시 그림 → 다시 받기가 돌지 않게). 그 줄을 다시 펴면 다시 받는다
function loadPrev(s) {
  const have = prevSteps.get(s.id), sig = String(s.steps);
  if (have === "loading" || have?.sig === sig) return;
  prevSteps.set(s.id, "loading");
  fetch(`/api/sessions/${encodeURIComponent(s.id)}/steps`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((steps) => prevSteps.set(s.id, { sig, steps }), () => prevSteps.set(s.id, { sig, error: true }))
    .finally(() => { renderPlan.key = null; queueRender("view"); });
}
// 줄 펴기·접기. 찾기로 펼쳐 둔 자리는 사용자가 줄을 만지면 놓는다
function togglePlan(key, open) {
  const m = /^p:([^:]+)$/.exec(key);
  if (m && open && prevSteps.get(m[1])?.error) prevSteps.delete(m[1]);
  state.planOpen.set(key, open);
  state.planReveal = null;
  renderPlan.key = null;
  queueRender("view");
}
const togPad = () => el("span", "tog");
const togBtn = (key, open) => {
  const b = el("button", "tog", open ? "▾" : "▸");
  b.type = "button";
  b.dataset.tog = key;
  b.title = open ? "접기" : "펴기";
  b.setAttribute("aria-expanded", String(open));
  return b;
};

function renderPlan(scene, now) {
  renderAgents(scene, now);
  const body = $("plan-body"), cur = currentStep(scene), nowBox = $("plan-now");
  const steps = Object.values(scene.items).filter((it) => it.kind === "step").sort((a, b) => a.ord - b.ord);
  const prevs = prevConvs();
  // 지금 단계: 스크롤해도 위에 남는다
  nowBox.hidden = !cur;
  // 1초마다 불린다. 바뀔 때만 다시 만든다(전에는 매번 새로 만들어 반짝임이 매초 처음부터 다시 시작했다)
  const st = cur && own(scene.items, cur), nowKey = st ? `${st.status}\n${st.title}` : null;
  if (st && (nowKey !== renderPlan.nowKey || !nowBox.firstChild)) {
    const head = el("span", `st-${st.status}`);
    head.append(el("span", "ico", ST_ICO[st.status]), document.createTextNode(" 지금: "), el("span", "key", st.title));
    nowBox.replaceChildren(addShine(head));
  }
  renderPlan.nowKey = nowKey;
  const empty = el("p", "row2", "Claude 가 plan 으로 작업을 올리면 여기에 보입니다.");
  if (!steps.length && !prevs.length) {
    renderPlan.key = null;
    body.replaceChildren(empty);
    return;
  }
  const ids = new Set(steps.map((s) => s.id));
  const parentOf = (x) => (x.parent && ids.has(x.parent) ? x.parent : "");
  const kidsOf = new Map();
  for (const s of steps) { const p = parentOf(s); if (!kidsOf.has(p)) kidsOf.set(p, []); kidsOf.get(p).push(s); }
  const kids = (id) => kidsOf.get(id) || [];
  // 끝난 것: 끝났고 아래도 모두 끝났다. 아래가 있으면 제 상태가 남아 있어도(작업을 닫는 것을 잊음) 아래가 모두 끝나면 끝난 것이다.
  // 지금 단계, 실패·막힘·대기는 끝난 것이 아니다
  const settled = new Map();
  const isSettled = (s) => {
    if (settled.has(s.id)) return settled.get(s.id);
    settled.set(s.id, false);
    const ks = kids(s.id);
    const v = s.id !== cur && !KEEP_OPEN.has(s.status) && (s.status === "done" || ks.length > 0) && ks.every(isSettled);
    settled.set(s.id, v);
    return v;
  };
  // 시작한 단계: 제가 할 일이 아니거나 아래에 시작한 단계가 있다
  const startedMemo = new Map();
  const isStarted = (s) => {
    if (startedMemo.has(s.id)) return startedMemo.get(s.id);
    startedMemo.set(s.id, false);
    const v = s.status !== "todo" || kids(s.id).some(isStarted);
    startedMemo.set(s.id, v);
    return v;
  };
  // 어떤 단계와 그 위 단계들
  const upFrom = (id) => { const set = new Set(); for (let x = id, i = 0; x && ids.has(x) && i < 100; x = parentOf(own(scene.items, x)), i++) set.add(x); return set; };
  const curUp = upFrom(cur), reveal = upFrom(state.planReveal);
  const topCur = [...curUp].find((id) => !parentOf(own(scene.items, id)));
  const isOpen = (key, dflt) => (state.planOpen.has(key) ? state.planOpen.get(key) : dflt);
  // 1초마다 불리므로 구조가 같으면 걸린 시간 글자만 고친다(다시 만들면 「보기」 강조와 대상 표시가 지워진다)
  const noteCount = (id) => { const from = bornT(scene, id); return scene.timeline.reduce((n, e) => n + (e.type === "note" && e.on === id && !(e.t < from) ? 1 : 0), 0); };
  const mailKey = (id) => { const ms = msgsTo(scene, id); return ms.length ? mailBadge(ms).title : ""; };
  const prevKey = prevs.map((p) => [p.id, sessName(p), p.startedAt, String(p.steps), isOpen(`p:${p.id}`, false) && (prevSteps.get(p.id)?.sig ?? prevSteps.get(p.id) ?? "")]);
  const key = JSON.stringify([cur, state.planReveal, [...state.planOpen], prevKey, steps.map((x) => [x.id, x.title, x.status, x.parent, x.note, !!x.answered, !!x.startT, noteCount(x.id), mailKey(x.id)])]);
  if (key === renderPlan.key && body.isConnected) {
    for (const li of body.querySelectorAll("li[data-id]")) {
      const stats = li.querySelector(":scope > .stats");
      const text = stats && statsText(stepStats(scene, li.dataset.id, now));
      if (stats && stats.textContent !== text) stats.textContent = text;
    }
    return;
  }
  renderPlan.key = key;
  const usesTasks = steps.some((s) => parentOf(s));
  // 한 층. 접기는 맨 위층과 지금 작업 안에서만 한다(사용자가 펼친 지난 작업·앞 대화는 다 보인다).
  // 끝난 것(앞 대화 줄 포함)은 마지막 둘만 남기고 그 위는 묶음 머리 한 줄 「이전에 끝난 … n개」 로 접는다(둘 넘게 숨길 때만).
  // 묶음을 펴면 숨긴 줄이 그 머리 아래 들여쓰기로 들어간다. 찾기·띠 「보기」 로 고른 단계를 품은 줄은 묶음에 넣지 않는다
  const level = (parent, rows, foldable) => {
    const ul = el("ul", "tree"), done = rows.filter((r) => r.prev || isSettled(r.s)), fk = `fold:${parent}`;
    const cand = foldable ? done.slice(0, Math.max(0, done.length - FOLD_KEEP)).filter((r) => !(r.s && reveal.has(r.s.id))) : [];
    const hidden = new Set(cand.length >= 2 ? cand : []);
    if (hidden.size) {
      const open = isOpen(fk, false), nPrev = cand.filter((r) => r.prev).length, nStep = cand.length - nPrev;
      const what = [nPrev && `앞 대화 ${nPrev}개`, nStep && `이전에 끝난 ${!parent && usesTasks ? "작업" : "단계"} ${nStep}개`].filter(Boolean).join(" · ");
      const li = el("li", "step fold"), head = el("div", "head st-done");
      head.title = `끝난 것은 최근 ${FOLD_KEEP}개만 펼쳐 두고, 그 앞은 이 줄에 접어 둡니다`;
      head.append(togBtn(fk, open), el("span", "ico", ST_ICO.done), el("span", "title", what));
      li.append(head);
      if (open) { const sub = el("ul", "tree"); for (const r of cand) sub.append(r.prev ? prevLi(r.prev) : stepLi(r.s)); li.append(sub); }
      ul.append(li);
    }
    for (const r of rows) if (!hidden.has(r)) ul.append(r.prev ? prevLi(r.prev) : stepLi(r.s));
    return ul;
  };
  const stepLi = (s) => {
    const ks = kids(s.id), done = isSettled(s);
    const li = el("li", "step" + (s.id === cur ? " cur" : "") + (done ? " settled" : "") + (s.id === topCur ? " card" : ""));
    if (s.id === topCur) li.style.setProperty("--card", `var(--s-${st.status})`); // 카드 띠 색 = 지금 단계의 상태
    li.dataset.id = s.id;
    li.tabIndex = 0; // 키보드로 단계에 가서 Enter 로 Claude 에 보낸다
    markSend(li, "단계");
    // 아래가 열려 있는 줄: 지금 작업, 찾기로 고른 자리, 끝나지 않았고 시작한 줄(실패·막힘·대기가 보이게). 끝난 줄과 아직 시작하지 않은 줄
    // (저도 아래도 모두 할 일)은 닫혀 있다. 위 단계를 할 일로 둔 채 하위 단계만 진행하기도 하므로 아래까지 본다
    const open = ks.length > 0 && (reveal.has(s.id) || isOpen(s.id, curUp.has(s.id) || (!done && isStarted(s))));
    const head = el("div", `head st-${s.status}`);
    head.append(ks.length ? togBtn(s.id, open) : togPad(), el("span", "ico", ST_ICO[s.status]), el("span", "title", s.title));
    if (!["todo", "doing", "done"].includes(s.status)) head.append(el("span", "tag", ST_KO[s.status])); // 끝은 ✓ 로 충분하다
    if (s.answered) head.append(el("span", "tag", "답 받음"));
    const ms = msgsTo(scene, s.id);
    if (ms.length) {
      const mb = mailBadge(ms), mail = el("span", "mail" + (mb.queued ? " queued" : ""), mb.text);
      mail.title = mb.title;
      head.append(mail);
    }
    li.append(head);
    if (s.startT) li.append(el("div", "stats", statsText(stepStats(scene, s.id, now))));
    if (s.note) li.append(el("div", "snote", s.note));
    const notes = scene.timeline.filter((e) => e.type === "note" && e.on === s.id && !(e.t < (s.bornT || 0)));
    if (notes.length) li.title = notes.map((n) => n.text).join("\n");
    if (open) li.append(level(s.id, ks.map((k) => ({ s: k })), curUp.has(s.id)));
    return li;
  };
  // 앞 대화 줄: 읽기만 한다(보내기·Enter 보내기·찾기 표시를 붙이지 않는다). 펼치면 그 대화의 단계를 받아 모두 보인다
  const prevLi = (p) => {
    const k = `p:${p.id}`, open = isOpen(k, false), li = el("li", "step prev settled"), head = el("div", "head st-done");
    head.append(togBtn(k, open), el("span", "ico", ST_ICO.done), el("span", "title", `${fmtWhen(p.startedAt, now)} · ${sessName(p)}`), el("span", "tag", "앞 대화"));
    li.append(head);
    if (open) {
      const got = prevSteps.get(p.id);
      loadPrev(p);
      if (got?.steps) li.append(readOnly(p.id, got.steps));
      else li.append(el("div", "snote", got?.error ? "단계를 받지 못했습니다(접었다 다시 펴면 다시 받습니다)" : "불러오는 중…"));
    }
    return li;
  };
  const readOnly = (sid, list) => {
    const have = new Set(list.map((x) => x.id)), up = (x) => (x.parent && have.has(x.parent) ? x.parent : "");
    const sub = (parent) => {
      const ul = el("ul", "tree");
      for (const x of list.filter((y) => up(y) === parent)) {
        const li = el("li", "step ro"), head = el("div", `head st-${x.status}`), k = `p:${sid}:${x.id}`, has = list.some((y) => up(y) === x.id), open = has && isOpen(k, false);
        head.append(has ? togBtn(k, open) : togPad(), el("span", "ico", ST_ICO[x.status] || ""), el("span", "title", x.title || x.id));
        li.append(head);
        if (x.note) li.append(el("div", "snote", x.note));
        if (open) li.append(sub(x.id));
        ul.append(li);
      }
      return ul;
    };
    return sub("");
  };
  const act = document.activeElement, inBody = act && body.contains(act);
  const keep = inBody && act.matches("li[data-id]") ? act.dataset.id : null, keepTog = inBody && act.matches("button.tog") ? act.dataset.tog : null;
  const asked = !askBtn.hidden && askFor === act; // 되돌린 초점이 말풍선을 새로 띄우지 않게
  body.replaceChildren(level("", [...prevs.map((p) => ({ prev: p })), ...kids("").map((s) => ({ s }))], true), ...(steps.length ? [] : [empty]));
  const li = keep && body.querySelector(`li[data-id="${CSS.escape(keep)}"]`);
  if (li) {
    li.focus({ preventScroll: true });
    if (asked) showAsk(li); else hideAsk(true);
  }
  if (keepTog) body.querySelector(`button.tog[data-tog="${CSS.escape(keepTog)}"]`)?.focus({ preventScroll: true });
}

// 작업 알림 입력: 새 기록은 훅이 sys 로 표시한다. 그 전에 쌓인 기록은 글 모양으로 알아본다
const isSysPrompt = (e) => e.sys || /^\s*<task-notification>/.test(e.text || "");
const sysText = (e) => (e.sys ? e.text : (String(e.text).match(/<summary>([\s\S]*?)(<\/summary>|$)/) || [])[1] || "백그라운드 작업 알림");

// 타임라인의 사실 한 줄을 표지와 글로 나눈다(표지 칸에 들어가게 짧게)
function factParts(e) {
  switch (e.f) {
    case "start": return ["세션", `시작 (${e.source})`];
    case "prompt": return ["알림", sysText(e)];
    case "edit": return ["수정", `${base(e.path)}${e.lines ? ":" + e.lines : ""}`];
    case "edit-fail": return ["수정 실패", `${base(e.path)}: ${e.error}`];
    case "todo": return ["할 일", `${e.tool}: ${e.text}`];
    case "agent-start": return ["에이전트", `시작${e.agentType ? " " + e.agentType : ""}`];
    case "agent-stop": return ["에이전트", `끝${e.agentType ? " " + e.agentType : ""}${e.last ? ": " + e.last : ""}`];
    case "notify": return ["입력 필요", e.text || ""];
    case "stop": return ["차례 끝", e.last || ""];
    case "end": return ["세션", `끝${e.reason ? ` (${e.reason})` : ""}`];
    case "gone": return ["세션", "끝 (claude 프로세스 없음)"];
    case "quiet": return ["차례 끝", "오래 조용해 쉼으로 둠 (중단된 듯)"];
    default: return [e.f, ""];
  }
}

// 하위 에이전트 이름표: 이름(맡은 일의 설명, 없으면 종류)과 색(id 로 고른 8색 가운데 하나, 점에만 쓴다).
// 계획 칸 위·타임라인 줄 앞·거르기 줄에 같은 모양으로 쓰고, 누르면 타임라인을 그 에이전트의 줄만 보이게 한다
const AGENT_COLORS = 8;
const agentOf = (scene, e) => (e.type === "run" ? own(scene.runs, e.id)?.agent : e.agent);
// 1.4.0 전 기록에는 이름표(agents)가 없다. 그때는 타임라인의 시작 줄에 실린 종류를 쓴다(타임라인이 늘 때만 다시 모음)
const oldTypes = new WeakMap();
function startType(scene, id) {
  let m = oldTypes.get(scene);
  if (!m || m.n !== scene.timeline.length) {
    m = { n: scene.timeline.length, types: new Map() };
    for (const e of scene.timeline) if (e.f === "agent-start" && e.agent && e.agentType) m.types.set(e.agent, e.agentType);
    oldTypes.set(scene, m);
  }
  return m.types.get(id) || "";
}
function subInfo(scene, id) {
  const a = own(scene.agents || {}, id);
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return { name: a?.desc || a?.type || startType(scene, id) || "에이전트", color: `ac${h % AGENT_COLORS}` };
}
function agentTag(scene, id) {
  const { name, color } = subInfo(scene, id), b = el("button", `atag ${color}`);
  b.type = "button";
  b.dataset.agent = id;
  b.append(el("span", "adot"), el("span", "aname", name));
  b.title = `${name}\n누르면 타임라인에 이 에이전트의 줄만 보입니다(다시 누르면 풀림)`;
  return b;
}
// 같은 이름표를 다시 누르면 풀린다
function setTlAgent(id) {
  state.tlAgent = state.tlAgent === id ? null : id;
  state.tlFocus = null; // 찾기로 펼쳐 둔 줄이 거르기를 비켜 보이지 않게
  queueRender();
}

// 타임라인 거르기: 종류별로 켜고 끈다(눌린 것이 보이는 것)
const TL_KINDS = [["talk", "대화"], ["run", "명령"], ["file", "파일"], ["note", "메모"], ["agent", "에이전트"]];
const tlHide = new Set(Array.isArray(store.json("atv.tlHide", [])) ? store.json("atv.tlHide", []) : []);
function tlKind(e) {
  if (e.type === "msg") return "talk";
  if (e.type === "note") return "note";
  if (e.type === "run") return "run";
  if (e.f === "edit" || e.f === "edit-fail" || e.f === "todo") return "file";
  if (e.f === "agent-start" || e.f === "agent-stop") return "agent";
  return "talk";
}
for (const [k, label] of TL_KINDS) {
  const b = el("button", "mini", label);
  b.type = "button";
  b.setAttribute("aria-pressed", String(!tlHide.has(k)));
  b.addEventListener("click", () => {
    if (tlHide.has(k)) tlHide.delete(k); else tlHide.add(k);
    b.setAttribute("aria-pressed", String(!tlHide.has(k)));
    store.set("atv.tlHide", JSON.stringify([...tlHide]));
    queueRender();
  });
  $("tl-filters").append(b);
}

// 타임라인 줄 요소. 열쇠는 기록 번호와 그 줄의 모양을 바꾸는 값(실행 상태·걸린 시간, 보낸 글 상태, 묶은 수정 횟수)이다.
// 기록 번호는 세션마다 따로 매기므로 다른 세션·스냅샷으로 바꿀 때 비운다
let tlCache = new Map();
// 타임라인 줄 하나를 가리키는 열쇠(한 기록에 줄이 여럿일 수 있다: 모아 보내기)
const tlKey = (e) => `${e.seq}:${e.mid || e.id || ""}`;
function rowKey(scene, row, now) {
  if (row.mark) return "mark";
  const e = row.e;
  if (e.type === "msg") return `m${e.seq}:${JSON.stringify(own(scene.msgs || {}, e.mid))}:${agentName(state.sessions.get(state.sid))}`;
  // 하위 에이전트 줄은 이름표 이름도 열쇠에 넣는다(설명이 시작 뒤에 올 수 있다)
  const sub = agentOf(scene, e), tag = sub ? `:${subInfo(scene, sub).name}` : "";
  // 실행 줄의 걸린 시간은 열쇠에 넣지 않고 같은 줄의 글자만 고친다(매초 새로 만들면 누르는 사이 줄이 바뀌어 클릭이 사라진다)
  if (e.type === "run") return `r${e.seq}:${JSON.stringify(own(scene.runs, e.id))}${tag}`;
  return `${e.type}${e.seq}:${row.n}${tag}`;
}
const runDur = (r, now) => { const d = r.state === "running" || r.state === "wait" ? now - r.start : r.dur ?? (r.end && r.start ? r.end - r.start : null); return d == null ? null : fmtDur(d); };
function tlRow(scene, { mark, e, n, edits }, now) {
  if (mark) return el("li", "new-mark", "▲ 여기부터 새것");
  const li = el("li");
  li.dataset.seq = e.seq; // 찾기가 이 줄로 온다
  li.dataset.key = tlKey(e);
  li.append(el("span", "when", fmtClock(e.t)));
  // 한 줄 = 시각 | 종류 표지 | 글 세 칸(.tl-k·.tl-t). 표지 칸 폭이 같아 글 머리가 줄마다 맞고, 넘어간 줄도 글 머리 아래에서 잇는다
  const kind = (cls, label) => li.append(el("span", `tl-k${cls ? " k " + cls : ""}`, label));
  const body = (...parts) => { const t = el("span", "tl-t"); t.append(...parts); li.append(t); return t; };
  // 긴 글(사용자 입력·작업 알림·화판 글·차례 끝 답)은 3줄로 접고, 누르거나 Enter 로 전체 보기 창을 연다
  const full = () => { li.classList.add("full"); li.tabIndex = 0; li.title = "누르면 전체를 봅니다"; };
  if (e.type === "msg") {
    const m = own(scene.msgs || {}, e.mid);
    kind(m.state, MSG_STATE_KO[m.state] || m.state);
    body(`화판 → ${agentName(state.sessions.get(state.sid))} (${MSG_KIND_KO[m.kind]}${m.target ? " · " + m.target.id : ""}): ${m.text}`);
    li.classList.add("prompt");
    full();
  } else if (e.type === "note") {
    kind(e.kind || "note", NOTE_KO[e.kind] || "메모");
    body(e.text + (e.on ? ` (${e.on})` : ""));
    if (safeRef(e.ref)) { li.classList.add("copy"); li.dataset.ref = e.ref; }
  } else if (e.type === "run") {
    const r = own(scene.runs, e.id), dur = runDur(r, now);
    kind(r.state, RUN_KO[r.state] || r.state);
    const t = body(r.desc || r.cmd);
    if (dur != null) t.append(el("span", "dur", ` · ${dur}`)); // 걸린 시간은 글 뒤에(표지를 짧게 두어 칸 폭을 맞춘다)
    li.title = r.cmd + (r.error ? `\n${r.error}` : "");
    if (r.llm) t.prepend(el("span", "lltag", r.llm));
    if (r.agent) { li.classList.add("sub"); t.prepend(agentTag(scene, r.agent)); }
  } else {
    if (e.agent) li.classList.add("sub");
    if (e.f === "prompt") { li.classList.add(isSysPrompt(e) ? "sys" : "prompt"); full(); }
    if ((e.f === "stop" || e.f === "agent-stop") && e.last) full();
    // 사용자 입력은 「사용자」 표지를 붙여 화판에서 보낸 글·기계 기록과 가른다
    if (e.f === "prompt" && !isSysPrompt(e)) { kind("user", "사용자"); body(e.text); }
    else { const [label, text] = factParts(e); kind(`fact ${e.f}`, label); body(text); }
    if (e.agent) li.querySelector(".tl-t").prepend(agentTag(scene, e.agent));
    if (e.f === "edit") {
      const t = li.querySelector(".tl-t");
      t.append(el("span", "times", n > 1 ? `×${n}` : ""));
      // 바뀐 줄이 남은 수정은 더하기·빼기 수를 붙이고, 누르면(Enter 도) diff 창을 연다. 경로 복사는 그 창의 단추로
      const sum = (k) => edits.reduce((s, x) => s + (x[k] || 0), 0);
      if (DOC_RE.test(e.path || "")) {
        // md·html: 누르면 문서 창이 열리고 이 수정이 바꾼 문단으로 옮겨 간다. diff 는 문서 창의 「바뀐 줄」
        if (edits.some((x) => x.diff)) t.append(" ", el("span", "dadd", `+${sum("add")}`), " ", el("span", "ddel", `−${sum("del")}`));
        li.classList.add("doc");
        li.tabIndex = 0;
        li.dataset.path = e.path;
        li.dataset.dseqs = edits.filter((x) => x.diff).map((x) => x.seq).join(",");
        li.title = `${e.path}\n누르면 문서를 엽니다(바뀐 문단 표시) · diff 는 문서 창의 「바뀐 줄」`;
      } else if (edits.some((x) => x.diff)) {
        t.append(" ", el("span", "dadd", `+${sum("add")}`), " ", el("span", "ddel", `−${sum("del")}`));
        li.classList.add("diff");
        li.tabIndex = 0;
        li.dataset.seqs = edits.map((x) => x.seq).reverse().join(",");
        li.dataset.path = e.path || "";
        li.title = `${e.path}\n누르면 바뀐 줄을 봅니다`;
      } else if (safeRef(e.path)) {
        const line = String(e.lines || "").match(/^\d+/);
        li.classList.add("copy");
        li.dataset.ref = e.path + (line ? ":" + line[0] : "");
        li.title = e.path;
      }
    }
  }
  return li;
}
// 자식들을 nodes 순서로 맞춘다. 빠진 요소를 먼저 떼고, 이미 제자리에 있는 요소는 건드리지 않는다
function reconcile(parent, nodes) {
  const want = new Set(nodes);
  for (let c = parent.firstChild; c;) { const nx = c.nextSibling; if (!want.has(c)) c.remove(); c = nx; }
  let cur = parent.firstChild;
  for (const n of nodes) {
    if (n === cur) cur = cur.nextSibling;
    else parent.insertBefore(n, cur);
  }
}

// 거르기 줄 끝의 「● 이름 ✕」: 이름표로 거르는 중일 때만. 누르면 풀린다
function renderAgentFilter(scene, id) {
  const old = $("tl-filters").querySelector("button.atag");
  if (!id) return old?.remove();
  const b = agentTag(scene, id);
  b.append(el("span", "ax", "✕"));
  b.setAttribute("aria-pressed", "true");
  b.title = `${subInfo(scene, id).name} 의 줄만 보는 중입니다. 누르면 풉니다`;
  if (old?.dataset.agent === id && old.textContent === b.textContent) return;
  if (old) old.replaceWith(b); else $("tl-filters").append(b);
}

function renderTimeline(scene, now) {
  const ol = $("tl-body"), box = $("timeline");
  const items = [];
  // 시작 없이 끝만 온 하위 에이전트(종류도 없음)는 Claude Code 안쪽 보조 에이전트(다음 입력 제안 따위)로 보여 숨긴다
  const started = new Set(scene.timeline.filter((e) => e.f === "agent-start" && e.agent).map((e) => e.agent));
  const helper = (e) => e.f === "agent-stop" && !e.agentType && !started.has(e.agent);
  // 보통은 최근 400줄. 찾기로 고른 줄(tlFocus)이 그보다 옛것이거나 거르기로 숨긴 것이어도 그 줄까지 보인다
  const fi = state.tlFocus != null ? scene.timeline.findIndex((e) => e.seq === state.tlFocus) : -1;
  const from = Math.max(0, scene.timeline.length - 400), focus = fi >= 0 ? state.tlFocus : null;
  // 이름표로 고른 하위 에이전트가 있으면 그 에이전트의 줄만(종류 거르기는 걸고 「에이전트」 끄기는 보지 않는다).
  // 오래 돈 에이전트의 시작 줄이 빠지지 않게 세션 전체에서 고른 뒤 최근 400줄로 자른다
  const only = state.tlAgent;
  renderAgentFilter(scene, only);
  const entries = (only
    ? scene.timeline.filter((e) => e.seq === focus || (agentOf(scene, e) === only && (tlKind(e) === "agent" || !tlHide.has(tlKind(e))))).slice(-400)
    : scene.timeline.slice(fi >= 0 ? Math.min(fi, from) : from).filter((e) => e.seq === focus || (!tlHide.has(tlKind(e)) && !(agentOf(scene, e) && tlHide.has("agent")) && !helper(e)))
  ).reverse();
  // 먼저 줄을 정한다: 「여기부터 새것」 표시, 같은 파일을 잇달아 고친 기록은 한 줄로(가장 최근 줄에 횟수를 붙인다)
  const rows = [];
  let marked = false, prevEdit = null;
  for (const e of entries) {
    if (!marked && state.markerSeq && !state.replay && e.seq <= state.markerSeq && entries[0].seq > state.markerSeq) {
      rows.push({ mark: true });
      marked = true;
      prevEdit = null;
    }
    if (e.type === "fact" && e.f === "edit" && e.seq !== focus && prevEdit && prevEdit.e.seq !== focus && prevEdit.e.path === e.path && prevEdit.e.agent === e.agent) { prevEdit.n++; prevEdit.edits.push(e); continue; }
    prevEdit = null;
    if ((e.type === "msg" && !own(scene.msgs || {}, e.mid)) || (e.type === "run" && !own(scene.runs, e.id))) continue;
    const row = { e, n: 1, edits: [e] }; // edits: 한 줄로 묶인 수정(최근 것부터)
    rows.push(row);
    if (e.type === "fact" && e.f === "edit") prevEdit = row;
  }
  // 줄마다 그 모양을 정하는 값으로 열쇠를 만들고, 열쇠가 같으면 지난번 요소를 그대로 쓴다.
  // 바뀌지 않은 줄을 다시 만들지 않으므로 사건 하나에 새 줄 하나만 배치된다(전에는 400줄을 매번 새로 만들었다)
  const next = new Map();
  for (const row of rows) {
    let key = rowKey(scene, row, now);
    while (next.has(key)) key += "'"; // 같은 열쇠가 둘이면(같은 기록 번호의 줄 둘) 따로 만든다
    const li = tlCache.get(key) || tlRow(scene, row, now);
    if (row.e?.type === "run") {
      const dur = runDur(own(scene.runs, row.e.id), now), span = li.querySelector(".tl-t > .dur");
      if (span && dur != null && span.textContent !== ` · ${dur}`) span.textContent = ` · ${dur}`;
    }
    next.set(key, li);
    items.push(li);
  }
  tlCache = next;
  // 줄 앞 이름표의 눌림 표시(거르는 중인 에이전트). 줄은 거르기와 상관없이 다시 쓰므로 여기서 맞춘다
  for (const li of items) for (const b of li.querySelectorAll("button.atag")) b.setAttribute("aria-pressed", String(state.tlAgent === b.dataset.agent));
  // 새 항목은 위에 붙는다. 사용자가 아래(옛 기록)를 보고 있으면 보던 자리를 지키고 「새 항목」 단추를 띄운다
  const latest = scene.timeline.length ? scene.timeline[scene.timeline.length - 1].seq : 0;
  const away = box.scrollTop > 8 && !state.replay;
  // 보던 줄(칸 위쪽에 걸친 첫 줄)을 기준으로 삼는다. 줄을 넣고 「새 항목」 단추까지 띄운 뒤 그 줄이 같은 자리에 오게 스크롤을 옮긴다
  // (단추도 목록을 밀어낸다). 그 줄이 없어졌으면(모양이 바뀌어 새로 만듦) 높이 차이로 맞춘다
  let anchor = null, top = 0;
  const before = away ? box.scrollHeight : 0;
  if (away) {
    const edge = box.getBoundingClientRect().top;
    anchor = [...ol.children].find((li) => li.getBoundingClientRect().bottom > edge) || null;
    if (anchor) top = anchor.getBoundingClientRect().top;
  }
  // 도는 명령 줄은 걸린 시간 때문에 매초 새로 만든다. 그 줄의 이름표에 있던 키보드 초점을 새 줄의 이름표로 옮긴다
  const act = document.activeElement, tagRow = act?.matches?.("button.atag") && ol.contains(act) ? act.closest("li")?.dataset.key : null;
  reconcile(ol, items);
  if (tagRow && !act.isConnected) ol.querySelector(`li[data-key="${CSS.escape(tagRow)}"] button.atag`)?.focus({ preventScroll: true });
  if (!away) state.tlTopSeq = latest;
  const fresh = scene.timeline.filter((e) => e.seq > state.tlTopSeq).length;
  const btn = $("tl-new");
  btn.hidden = !away || !fresh;
  btn.textContent = `▲ 새 항목 ${fresh}개`;
  if (away) box.scrollTop += anchor?.isConnected ? anchor.getBoundingClientRect().top - top : box.scrollHeight - before;
}
$("tl-new").addEventListener("click", () => { $("timeline").scrollTo({ top: 0, behavior: "smooth" }); });
$("timeline").addEventListener("scroll", () => {
  // 맨 위로 오면 찾기로 펼친 옛 줄을 접는다(찾은 줄로 옮기느라 맨 위가 된 것은 빼고)
  if ($("timeline").scrollTop <= 8 && state.tlFocus != null && performance.now() - (state.tlJumpT || 0) > 600) { state.tlFocus = null; queueRender("view"); }
  if ($("timeline").scrollTop <= 8 && !$("tl-new").hidden) queueRender();
});
$("popout").addEventListener("click", () => {
  if (!state.sid) return;
  window.open(`/?only=tl#s=${encodeURIComponent(state.sid)}`, `atv-tl-${state.sid}`, "popup,width=520,height=860");
});

function renderReplay() {
  const slider = $("slider"), label = $("replay-label");
  if (state.replay) {
    slider.max = String(state.replay.records.length - 1);
    slider.value = String(state.replay.idx);
    const r = state.replay.records[state.replay.idx];
    label.textContent = r ? `재생 ${state.replay.idx + 1}/${state.replay.records.length} · ${fmtClock(r.t)}` : "재생";
  } else {
    slider.max = String(Math.max(state.seq - 1, 0));
    slider.value = slider.max;
    label.textContent = `실시간 · 사건 ${state.seq}`;
  }
  $("live").disabled = !state.replay;
  const rp = state.replay, atEnd = !!rp && rp.idx >= rp.records.length - 1;
  const [ico, name] = state.play ? ["i-pause", "멈춤"] : atEnd ? ["i-replay", "처음부터 다시 재생"] : rp ? ["i-play", "재생"] : ["i-play", "처음부터 재생"];
  const btn = $("play");
  setIcon(btn.querySelector("svg"), ico);
  btn.setAttribute("aria-label", name);
  btn.title = name;
  const next = REPLAY_SPEEDS[(REPLAY_SPEEDS.indexOf(replaySpeed) + 1) % REPLAY_SPEEDS.length];
  $("speed").textContent = `${replaySpeed}×`;
  $("speed").setAttribute("aria-label", `재생 빠르기 ${replaySpeed}×`);
  $("speed").title = `재생 빠르기 ${replaySpeed}× · 누르면 ${next}×`;
}

// 이 브라우저가 마지막으로 본 사건 번호를 기억한다(보이는 동안만)
function markSeen() {
  if (!state.sid || state.replay || document.visibilityState !== "visible") return;
  store.set(`atv.seen.${state.sid}`, String(state.seq));
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state.sid) {
    state.markerSeq = Number(store.get(`atv.seen.${state.sid}`) || 0);
    queueRender();
  }
});

// ---- 재생 ----
async function enterReplay(idx) {
  if (!state.sid) return;
  if (!state.replay) {
    if (state.replayLoading) return; // 이미 받는 중
    const sid = state.sid, token = ++state.replayToken;
    state.replayLoading = [];
    $("auto-place").hidden = true;
    $("plan-now").classList.remove("live"); // 지난 기록을 받는 동안에도 반짝이지 않게
    let records;
    try {
      const r = await fetch(`/api/sessions/${encodeURIComponent(sid)}/log`);
      records = r.ok ? await r.json() : null;
    } catch { records = null; }
    if (token !== state.replayToken || sid !== state.sid) return; // 그사이 세션을 바꿨다
    const waiting = state.replayLoading;
    state.replayLoading = null;
    if (!records) return toast("기록을 받지 못했습니다");
    const last = records.length ? records[records.length - 1].seq : 0;
    for (const rec of waiting) if (rec.seq > last) records.push(rec);
    state.replay = { records, idx: 0, scene: newScene() };
    canvas.invalidate();
  }
  const rp = state.replay;
  rp.idx = Math.max(0, Math.min(idx, rp.records.length - 1));
  rp.scene = newScene();
  for (let i = 0; i <= rp.idx; i++) applyRes(rp.scene, rp.records[i].res);
  queueRender();
}
$("slider").addEventListener("input", (ev) => {
  const v = Number(ev.target.value);
  stopPlay(); // 손으로 옮기면 흘려 보기를 멈춘다
  if (!state.replay && v >= Number(ev.target.max)) return;
  enterReplay(v);
});
$("live").addEventListener("click", () => {
  stopPlay();
  state.replay = null;
  canvas.invalidate();
  queueRender();
});

// ---- 재생 단추: 기록을 차례로 흘려 본다 ----
// 한 걸음은 다음 기록까지의 실제 시간을 0.1~1초로 자른 뒤 빠르기로 나눈 만큼(몰려 온 기록은 빨리, 긴 멈춤은 1초로)
const REPLAY_SPEEDS = [1, 4, 16], STEP_MIN = 100, STEP_MAX = 1000;
let replaySpeed = REPLAY_SPEEDS.includes(Number(store.get("atv.replaySpeed"))) ? Number(store.get("atv.replaySpeed")) : 1;
const stepWait = (rp) => Math.min(STEP_MAX, Math.max(STEP_MIN, rp.records[rp.idx + 1].t - rp.records[rp.idx].t)) / replaySpeed;
async function startPlay() {
  const sid = state.sid, rp = state.replay;
  // 끝은 누른 때의 마지막 기록이다(기록을 받는 사이에 온 것은 넣지 않는다)
  const upto = rp ? rp.records[rp.records.length - 1]?.seq ?? 0 : state.seq;
  // 기록을 받는 동안에도 흘려 보는 중으로 둔다(단추는 ❚❚). 그래야 멈춤·슬라이더·탭 숨김·세션 바꿈이 이 재생을 거둔다
  const p = state.play = { end: -1, timer: 0 };
  queueRender();
  if (!rp || rp.idx >= rp.records.length - 1) await enterReplay(0); // 실시간이거나 끝이면 처음부터
  if (state.play !== p) return; // 기다리는 사이 멈췄다
  const now = state.replay;
  if (!now || state.sid !== sid) return stopPlay(); // 기록을 받지 못했거나 그사이 세션을 바꿨다
  let end = now.records.length - 1;
  while (end > 0 && now.records[end].seq > upto) end--;
  p.end = end;
  if (now.idx >= end) stopPlay();
  else playStep(stepWait(now));
}
function playStep(delay) {
  const p = state.play;
  p.timer = setTimeout(() => {
    const rp = state.replay;
    if (state.play !== p || !rp) return;
    if (canvas.busy()) return playStep(50); // 화판이 배치를 재는 동안에는 기다린다(그림이 자리 잡기 전에 넘어가지 않게)
    // 앞으로 한 걸음은 지금 장면에 다음 기록만 쌓는다(슬라이더처럼 처음부터 다시 쌓지 않는다)
    rp.idx++;
    applyRes(rp.scene, rp.records[rp.idx].res);
    queueRender();
    if (rp.idx >= p.end) stopPlay();
    else playStep(stepWait(rp));
  }, delay);
}
function stopPlay() {
  if (!state.play) return;
  clearTimeout(state.play.timer);
  state.play = null;
  queueRender();
}
$("play").addEventListener("click", () => (state.play ? stopPlay() : startPlay()));
$("speed").addEventListener("click", () => {
  replaySpeed = REPLAY_SPEEDS[(REPLAY_SPEEDS.indexOf(replaySpeed) + 1) % REPLAY_SPEEDS.length];
  store.set("atv.replaySpeed", String(replaySpeed));
  renderReplay();
});
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") stopPlay(); }); // 안 보는 동안 흘러가 버리지 않게

// ---- 테마 ----
const THEMES = ["", "light", "dark"], THEME_KO = { "": "자동", light: "밝게", dark: "어둡게" }, THEME_ICO = { "": "i-auto", light: "i-sun", dark: "i-moon" };
function applyTheme(t) {
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  const next = THEMES[(THEMES.indexOf(t) + 1) % THEMES.length];
  setIcon($("theme").querySelector("svg"), THEME_ICO[t]);
  $("theme").setAttribute("aria-label", `테마: ${THEME_KO[t]}`);
  $("theme").title = `테마: ${THEME_KO[t]} · 누르면 ${THEME_KO[next]}`;
}
applyTheme(store.get("atv.theme") || "");
$("theme").addEventListener("click", () => {
  const cur = document.documentElement.dataset.theme || "";
  const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
  store.set("atv.theme", next);
  applyTheme(next);
  canvas.invalidate(); // Mermaid 색을 다시 그린다
  queueRender();
});
// ---- 도움말: 단추와 ? 키로 여닫는다. Esc 는 dialog 가 스스로 닫는다 ----
const help = $("help");
const toggleHelp = () => {
  if (help.open) return help.close();
  if (helpQ.value) { helpQ.value = ""; filterHelp(); } // 열 때마다 찾기를 비운다(닫을 때 비우면 곧바로 다시 연 창에 늦게 닿는다)
  help.showModal();
};
$("help-open").addEventListener("click", toggleHelp);
$("help-close").addEventListener("click", () => help.close());
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "?" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const t = ev.target;
  // 글을 쓰는 중. 도움말을 열면 초점이 가는 빈 찾기 칸에서는 ? 로 닫는다
  if (t instanceof HTMLElement && !(t.id === "help-q" && !t.value) && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  ev.preventDefault();
  toggleHelp();
});
// 도움말 찾기: 쓰는 대로 낱말이 모두 든 항목(이름·설명 한 쌍, 「자세히」 의 한 줄)만 남기고 낱말을 칠한다.
// 「자세히」 는 맞는 줄이 있으면 펼치고, 찾기를 비우면 찾기 전의 펼침으로 돌린다. 열 때마다 찾기를 비운다
const helpQ = $("help-q");
const helpWasOpen = new Map();
function helpMarks(root, words) {
  const out = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    const t = n.data.toLowerCase();
    for (const w of words) for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + w.length)) {
      const r = new Range();
      r.setStart(n, i);
      r.setEnd(n, i + w.length);
      out.push(r);
    }
  }
  return out;
}
function filterHelp() {
  const words = helpQ.value.trim().toLowerCase().split(/\s+/).filter(Boolean), on = words.length > 0;
  const has = (text) => words.every((w) => text.toLowerCase().includes(w));
  const ranges = [];
  const show = (els, text) => {
    const ok = !on || has(text);
    for (const e of els) { e.hidden = !ok; if (ok && on) ranges.push(...helpMarks(e, words)); }
    return ok;
  };
  for (const dl of help.querySelectorAll("dl")) {
    let n = 0;
    for (const dt of dl.querySelectorAll(":scope > dt")) if (show([dt, dt.nextElementSibling], `${dt.textContent} ${dt.nextElementSibling.textContent}`)) n++;
    dl.hidden = !n;
  }
  for (const d of help.querySelectorAll("details")) {
    const head = d.querySelector("summary").textContent;
    let n = 0;
    for (const li of d.querySelectorAll("li")) if (show([li], `${head} ${li.textContent}`)) n++;
    d.hidden = !n;
    if (on && n) ranges.push(...helpMarks(d.querySelector("summary"), words)); // 제목에서 맞은 낱말도 칠한다
    if (on) { if (!helpWasOpen.has(d)) helpWasOpen.set(d, d.open); d.open = n > 0; }
    else if (helpWasOpen.has(d)) d.open = helpWasOpen.get(d);
  }
  if (!on) helpWasOpen.clear();
  // 제목(h3)은 그 아래 묶음이 하나라도 보일 때만, 소개 글은 찾는 동안 숨긴다
  let h3 = null, seen = false, any = false;
  for (const c of help.children) {
    if (c.tagName === "H3") { if (h3) h3.hidden = !seen; h3 = c; seen = false; }
    else if (c.matches("dl, details") && !c.hidden) seen = any = true;
  }
  if (h3) h3.hidden = !seen;
  help.querySelector(".lead").hidden = on;
  $("help-none").hidden = !on || any;
  if (window.CSS?.highlights) {
    if (ranges.length) CSS.highlights.set("help-hit", new Highlight(...ranges));
    else CSS.highlights.delete("help-hit");
  }
}
helpQ.addEventListener("input", filterHelp);

// ---- 타임라인 전체 보기: 3줄로 접힌 줄(.full)을 누르거나 Enter 로 연다. Esc·「닫기」·바깥 누르기로 닫는다 ----
const tlFull = $("tl-full");
function openFull(li) {
  diffAsk++; // 받는 중인 diff 가 늦게 와도 이 글을 덮지 않게
  // 하위 에이전트 줄의 이름표(단추)는 글에서 빼고 제목에 붙인다
  const t = li.querySelector(".tl-t"), tag = t?.querySelector(":scope > .atag");
  $("tl-full-title").textContent = `${li.querySelector(".tl-k")?.textContent || ""} · ${li.querySelector(".when")?.textContent || ""}${tag ? ` · ${tag.textContent}` : ""}`;
  $("tl-full-body").textContent = t ? [...t.childNodes].filter((n) => n !== tag).map((n) => n.textContent).join("") : "";
  $("tl-full-body").classList.remove("diffs");
  $("tl-full-copy").hidden = true;
  tlFull.showModal();
  tlFull.scrollTop = 0;
}
// 바뀐 줄 창: 수정(seq)들을 옛것부터 차례로(최근 50번까지). 타임라인의 수정 줄(li.diff)과 그림의 파일 표시가 연다. 글은 서버에서 그때 받는다
let diffAsk = 0;
const DIFF_SEQS = 50; // 서버가 한 번에 주는 수
async function openDiff(all, path) {
  const seqs = all.slice(-DIFF_SEQS);
  const sid = state.sid, ask = ++diffAsk;
  const body = $("tl-full-body"), copy = $("tl-full-copy");
  $("tl-full-title").textContent = `수정 · ${base(path)}`;
  body.classList.add("diffs");
  body.replaceChildren(el("p", "dnote", "불러오는 중…"));
  copy.hidden = !safeRef(path);
  copy.dataset.path = path;
  tlFull.showModal();
  tlFull.scrollTop = 0;
  let got = null, from = 0;
  try {
    const r = await fetch(`/api/sessions/${encodeURIComponent(sid)}/diff?seq=${seqs.join(",")}`);
    if (r.ok) { const j = await r.json(); got = j.diffs; from = j.from || 0; }
  } catch { /* 아래에서 알린다 */ }
  // 그사이 창을 닫았거나 다른 줄·긴 글을 열었다. 닫힘 사건으로 번호를 올리지 않는다: 닫고 바로 다시 열면 늦게 온 닫힘이 새 요청을 버린다
  if (ask !== diffAsk || !tlFull.open) return;
  if (!got) return body.replaceChildren(el("p", "dnote", "바뀐 줄을 받지 못했습니다. 화판 서버가 떠 있는지 확인하세요."));
  const byseq = new Map(viewScene().timeline.filter((x) => x.type === "fact" && x.f === "edit").map((x) => [x.seq, x]));
  // 큰 수정이 여럿이면 서버가 최근 것부터 일정 크기까지만 준다(from 보다 옛 번호는 크기 때문에 빠짐, lib/server.js DIFF_SHOW_MAX)
  const shown = seqs.filter((q) => q >= from);
  const parts = all.length > shown.length ? [el("p", "dnote", `고친 ${all.length}번 가운데 최근 ${shown.length}번만 보입니다.`)] : [];
  for (const q of shown) {
    const e = byseq.get(q) || {}, text = got[q];
    parts.push(el("div", "dhead", `${e.t ? fmtClock(e.t) : ""}${e.lines ? " · " + e.lines : ""} · +${e.add || 0} −${e.del || 0}`));
    if (typeof text !== "string") { parts.push(el("p", "dnote", "이 수정의 바뀐 줄은 남아 있지 않습니다.")); continue; }
    const pre = el("pre", "diff");
    for (const line of text.split("\n")) pre.append(el("span", line.startsWith("@@") ? "dl hunk" : line[0] === "+" ? "dl add" : line[0] === "-" ? "dl del" : "dl", line));
    parts.push(pre);
    if (e.cut) parts.push(el("p", "dnote", "앞부분만 남겼습니다. 남기는 크기는 설정의 「수정 내용(diff) 보관」 에서 바꿉니다."));
  }
  body.replaceChildren(...parts);
}
const openRow = (li) => (li.classList.contains("doc") ? openDocPath(li.dataset.path, { seqs: li.dataset.dseqs ? li.dataset.dseqs.split(",").map(Number) : [] }) : li.classList.contains("diff") ? openDiff(li.dataset.seqs.split(",").map(Number), li.dataset.path) : openFull(li));
// 그림의 파일 표시(상자·목록 항목의 ref): md·html 이면 문서 창(ref 의 줄이 있으면 그 문단으로), 아니면 바뀐 줄
function openRef(ref) {
  if (!isDocRef(ref)) return openRefDiff(ref);
  const line = Number((/^:(\d+)/.exec(ref.slice(refPath(ref).length)) || [])[1]) || 0;
  return openDocPath(refPath(ref), { line });
}
// 이 세션에서 그 파일을 고친 바뀐 줄이 남아 있으면 그 창을, 없으면 경로 복사.
// 경로는 「수정됨」 표시와 같은 규칙으로 맞춘다(lib/scene.js). 다시 보기 중이면 그 시점까지의 수정만
function openRefDiff(ref) {
  const scene = viewScene(), cwd = scene.meta.cwd, target = normPath(refPath(ref), cwd);
  const edits = target ? scene.timeline.filter((e) => e.type === "fact" && e.f === "edit" && e.diff && normPath(e.path, cwd) === target) : [];
  if (!edits.length) return copyRef(ref);
  openDiff(edits.map((e) => e.seq), edits.at(-1).path);
}
// 글자를 끌어 고른 끝의 클릭은 열지 않는다. 이미 골라 둔 글자를 누른 클릭은 연다(누를 때 선택이 있었는지로 가른다)
let tlSelDown = true;
$("tl-body").addEventListener("pointerdown", () => { tlSelDown = getSelection().isCollapsed; }, true);
$("tl-body").addEventListener("click", (ev) => {
  if (ev.target.closest("button.atag")) return; // 이름표는 거르기(아래 side 의 처리)이고 줄의 창은 열지 않는다
  const li = ev.target.closest("li.full, li.diff, li.doc");
  if (!li || !(getSelection().isCollapsed || !tlSelDown)) return;
  openRow(li);
});
$("tl-body").addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter" || !ev.target.matches("li.full, li.diff, li.doc")) return;
  ev.preventDefault();
  openRow(ev.target);
});
$("tl-full-close").addEventListener("click", () => tlFull.close());
$("tl-full-copy").addEventListener("click", (ev) => copyRef(ev.currentTarget.dataset.path));
tlFull.addEventListener("click", (ev) => {
  if (ev.target !== tlFull) return; // 창 안의 글·단추
  const r = tlFull.getBoundingClientRect();
  if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) tlFull.close();
});

// ---- 문서: [계획 | 문서] 탭의 목록과 그림 자리의 문서 창 ----
// 목록은 서버가 범위(화판 프로젝트, 아니면 이어진 대화)의 수정 사실·그림 ref 에서 모은다(lib/docs.js). 문서는 /doc/<열쇠>/… 로 읽는다.
// 문서 창은 그림 위를 덮기만 한다(그림은 지우지 않아 닫으면 보던 배율·자리 그대로다)
const DOCS_TOP = 5;
const docs = { sid: null, key: null, list: [], total: 0, all: false, showHidden: false, filter: "", timer: 0, job: null, renderKey: null, req: 0, composing: false };
let docView = null; // 연 문서 { doc, stack, opener, openerDoc, text, heads, dirty }
let docAsk = 0; // 문서 창 요청 번호. 닫았다 다시 열어도 이어서 세어 늦게 온 앞 문서의 응답을 버린다
const planTab = () => (store.get("atv.planTab") === "docs" ? "docs" : "plan");
// 아직 열어 보지 않은 변경(점): 문서마다 마지막으로 연 시각. 처음 쓰는 브라우저는 그때부터 바뀐 것만 점을 단다
const SEEN_MAX = 500;
function docSeen() {
  const m = store.json("atv.docSeen", {});
  if (typeof m.since !== "number") { m.since = Date.now(); store.set("atv.docSeen", JSON.stringify(m)); }
  if (!isObj(m.ids)) m.ids = {};
  return m;
}
const unread = (d, seen) => d.state === "ok" && (d.t || 0) > (num(seen.ids[d.id], seen.since));
function markDocSeen(d) {
  if (!d.id) return;
  const m = docSeen();
  m.ids[d.id] = Math.max(Date.now(), d.t || 0);
  const ids = Object.keys(m.ids);
  if (ids.length > SEEN_MAX) for (const k of ids.sort((a, b) => m.ids[a] - m.ids[b]).slice(0, ids.length - SEEN_MAX)) delete m.ids[k];
  store.set("atv.docSeen", JSON.stringify(m));
}
const docState = (d) => (d.state === "missing" ? "없어진 파일" : d.state === "big" ? "2MB 가 넘어 열지 않음" : d.state === "bad" ? "읽을 수 없음" : "");

function queueDocs(delay = 300) {
  clearTimeout(docs.timer);
  docs.timer = setTimeout(fetchDocs, delay);
}
function fetchDocs() {
  clearTimeout(docs.timer);
  const sid = state.sid, n = ++docs.req; // 겹친 요청은 마지막 것만 쓴다
  if (!sid) return Promise.resolve();
  const job = (async () => {
    try {
      const r = await fetch(`/api/docs?id=${encodeURIComponent(sid)}`);
      if (!r.ok || sid !== state.sid || n !== docs.req) return;
      const j = await r.json();
      if (sid !== state.sid || n !== docs.req) return;
      Object.assign(docs, { sid, key: j.key, list: j.docs, total: j.total });
      renderDocs();
    } catch { /* 서버가 다시 뜨면 다음 사건에 다시 받는다 */ }
  })();
  docs.job = job;
  return job;
}
// 이 변경이 문서 목록을 바꿀 수 있나(md·html 수정, 문서를 가리키는 그림 부품)
const docRes = (res) => res.some((r) => (r.k === "tl" && r.v?.f === "edit" && DOC_RE.test(r.v.path || "")) || (r.k === "put" && isDocRef(r.v?.ref)));
// 다른 대화의 고친 파일 수가 바뀌었을 때 목록을 다시 받을지(같은 범위의 대화)
const inDocScope = (sid) => sid !== state.sid && (docs.key?.startsWith("p:") ? projOf(sid) === docs.key.slice(2) : rootOf(sid) === rootOf(state.sid));

function setPlanTab(tab, focus = false) {
  store.set("atv.planTab", tab);
  renderDocTabs();
  if (tab === "docs") renderDocs();
  if (focus) $(tab === "docs" ? "tab-docs" : "tab-plan").focus();
}
function renderDocTabs() {
  const on = planTab() === "docs", seen = docSeen();
  for (const [id, sel] of [["tab-plan", !on], ["tab-docs", on]]) { $(id).setAttribute("aria-selected", String(sel)); $(id).tabIndex = sel ? 0 : -1; }
  $("plan-body").hidden = on;
  $("docs-body").hidden = !on;
  const shown = docs.list.filter((d) => !d.hidden && d.main);
  $("docs-n").textContent = shown.length ? ` ${shown.length}` : "";
  const fresh = shown.some((d) => unread(d, seen));
  $("docs-dot").hidden = !fresh;
  $("tab-docs").title = fresh ? "문서: 아직 열어 보지 않은 변경이 있습니다" : "문서: 이 작업의 중요 문서(설계·계획·매뉴얼, 그림에 걸린 문서, 📌 고정)";
}
function docRow(d, seen) {
  const row = el("div", "drow" + (d.state !== "ok" ? " dim" : "") + (d.pin ? " pinned" : "") + (docView?.doc.id === d.id ? " open" : ""));
  row.dataset.doc = d.id;
  const open = el("button", "dopen");
  open.type = "button";
  open.title = d.path + (d.state === "ok" ? "\n누르면 문서를 엽니다" : `\n${docState(d)}`);
  const main = el("span", "dmain");
  main.append(el("span", "dtitle", (d.pin ? "📌 " : "") + (d.title || d.name)), el("span", "dsub", `${d.name} · ${docState(d) || d.dir}`));
  open.append(el("span", `dkind ${d.kind}`, d.kind === "html" ? "HTML" : "MD"), main, el("span", "dwhen", d.t || d.mtime ? fmtAgo(d.t || d.mtime, Date.now()) : ""));
  if (unread(d, seen)) { const dot = el("span", "udot"); dot.setAttribute("aria-label", "새 변경"); open.append(dot); }
  row.append(open);
  if (canWrite()) {
    const pin = el("button", "mini dpin", "📌");
    pin.type = "button";
    pin.setAttribute("aria-pressed", String(!!d.pin));
    pin.setAttribute("aria-label", d.pin ? `${d.title || d.name} 고정 풀기` : `${d.title || d.name} 맨 위에 고정`);
    pin.title = d.pin ? "고정 풀기" : "맨 위에 고정";
    const hide = el("button", "mini dhide", d.hidden ? "되살리기" : "✕");
    hide.type = "button";
    hide.setAttribute("aria-label", d.hidden ? `${d.title || d.name} 되살리기` : `${d.title || d.name} 목록에서 숨기기`);
    hide.title = d.hidden ? "목록에 되살립니다" : "목록에서 숨깁니다(맨 아래 「숨긴 문서」 에서 되살림)";
    row.append(pin, hide);
  }
  return row;
}
// 바뀐 것이 있을 때만 다시 만들고, 만들기 전 초점(문서 줄·단추)을 되돌린다. 걸러 찾기 칸은 한 번만 만들고 목록만 다시 채운다
// (칸을 새로 만들면 한글 조합이 끊긴다)
function renderDocs() {
  renderDocTabs();
  const body = $("docs-body");
  if (planTab() !== "docs" || docs.composing) return;
  const seen = docSeen(), minute = Math.floor(Date.now() / 60_000);
  const key = JSON.stringify([docs.sid, docs.list, docs.all, docs.showHidden, seen, minute, docView?.doc.id, canWrite()]);
  if (key === docs.renderKey && body.firstChild) return;
  docs.renderKey = key;
  const act = document.activeElement, back = body.contains(act) && act.id !== "docs-filter" ? { doc: act.closest(".drow")?.dataset.doc, cls: [...act.classList].find((c) => /^d(open|pin|hide|more|hid)$/.test(c)) } : null;
  const shown = docs.list.filter((d) => !d.hidden), hidden = docs.list.filter((d) => d.hidden);
  let q = $("docs-filter");
  if (!q) {
    q = el("input", "dfilter");
    q.id = "docs-filter";
    q.type = "search";
    q.placeholder = "제목·파일 이름으로 거르기";
    q.setAttribute("aria-label", "문서 거르기");
    body.append(q);
  }
  q.hidden = !(docs.all && shown.length > DOCS_TOP);
  q.value = docs.filter;
  for (const x of [...body.children]) if (x !== q) x.remove();
  if (!docs.all && !shown.some((d) => d.main)) body.append(el("p", "row2", docs.sid !== state.sid ? "불러오는 중…" : "이름에 설계·계획·매뉴얼 같은 말이 든 문서, 그림 상자가 가리키는 문서, 📌 고정한 문서가 여기에 모입니다." + (shown.length ? " 다른 문서는 아래 「모든 문서」 에 있습니다." : "")));
  body.append(el("div", "dlist main"));
  fillDocList(seen);
  if (shown.some((d) => !d.main)) {
    const more = el("button", "mini dmore", docs.all ? "중요 문서만 보기" : `모든 문서 ${shown.length}${docs.total > docs.list.length ? "+" : ""}개 ›`);
    more.type = "button";
    body.append(more);
  }
  if (hidden.length) {
    const hid = el("button", "mini dhid", docs.showHidden ? `숨긴 문서 ${hidden.length}개 접기` : `숨긴 문서 ${hidden.length}개`);
    hid.type = "button";
    hid.setAttribute("aria-expanded", String(docs.showHidden));
    body.append(hid);
    if (docs.showHidden) { const hl = el("div", "dlist hidden-docs"); hl.append(...hidden.map((d) => docRow(d, seen))); body.append(hl); }
  }
  if (back) {
    // 같은 줄의 같은 단추로. 그 줄이 없어졌으면(숨김) 첫 문서 줄이나 「숨긴 문서」 단추로
    const at = (back.doc && back.cls && body.querySelector(`.drow[data-doc="${CSS.escape(back.doc)}"] .${back.cls}`)) || (back.cls && !back.doc && body.querySelector(`.${back.cls}`)) || body.querySelector(".dopen, .dhid");
    at?.focus();
  }
}
// 중요 문서, 또는 「모든 문서」 에서 걸러 찾기에 맞는 문서
function fillDocList(seen = docSeen()) {
  const list = $("docs-body").querySelector(".dlist.main");
  if (!list) return;
  const shown = docs.list.filter((d) => !d.hidden), terms = docs.all ? searchTerms(docs.filter) : [];
  const pick = docs.all ? shown.filter((d) => !terms.length || matchAll(`${d.title} ${d.name} ${d.dir}`, terms)) : shown.filter((d) => d.main);
  list.replaceChildren(...pick.map((d) => docRow(d, seen)));
  if (docs.all && terms.length && !pick.length) list.append(el("p", "row2", "맞는 문서가 없습니다."));
}
async function docMark(d, which, on) {
  const out = await boardOp({ op: "doc-mark", id: state.sid, doc: d.id, [which]: on });
  if (out.msg) toast(out.msg);
  await fetchDocs();
}
$("tab-plan").addEventListener("click", () => setPlanTab("plan"));
$("tab-docs").addEventListener("click", () => setPlanTab("docs"));
$("plan-tabs").addEventListener("keydown", (ev) => {
  if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
  ev.preventDefault();
  setPlanTab(planTab() === "docs" ? "plan" : "docs", true);
});
$("docs-body").addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  if (b.classList.contains("dmore")) { docs.all = !docs.all; docs.filter = ""; return renderDocs(); }
  if (b.classList.contains("dhid")) { docs.showHidden = !docs.showHidden; return renderDocs(); }
  const d = docs.list.find((x) => x.id === b.closest(".drow")?.dataset.doc);
  if (!d) return;
  if (b.classList.contains("dopen")) return openDoc(d);
  if (b.classList.contains("dpin")) return docMark(d, "pin", !d.pin);
  if (b.classList.contains("dhide")) return docMark(d, "hide", !d.hidden);
});
$("docs-body").addEventListener("input", (ev) => { if (ev.target.id === "docs-filter") { docs.filter = ev.target.value; fillDocList(); } });
$("docs-body").addEventListener("compositionstart", () => { docs.composing = true; });
$("docs-body").addEventListener("compositionend", () => { docs.composing = false; });

// 경로(그림 ref·타임라인 수정 줄)로 열기: 목록에서 찾는다. 목록이 아직 없으면 받고 나서
async function openDocPath(p, opts = {}) {
  const target = normPath(p, viewScene().meta.cwd);
  if (docs.sid !== state.sid) await fetchDocs();
  else if (!docs.list.some((d) => d.path === target)) await fetchDocs(); // 방금 생긴 문서
  const d = docs.list.find((x) => x.path === target);
  if (!d) { await copyRef(p); toast("문서 목록에 없는 파일이라 경로를 복사했습니다"); return; }
  return openDoc(d, opts);
}
// 문서 창의 링크로 옮겨 간 문서(목록에 없을 수 있다): 같은 열쇠의 목록 문서로 절대 경로를 맞춘다
function linkedDoc(pathname) {
  const known = docs.list.find((d) => d.url === pathname);
  if (known) return known;
  const cap = pathname.split("/")[2], rel = (u) => u.split("/").slice(3).map(decodeURIComponent).join("/");
  const sib = docs.list.find((d) => d.url?.split("/")[2] === cap);
  const root = sib ? sib.path.slice(0, sib.path.length - rel(sib.url).length - 1) : "";
  const name = decodeURIComponent(pathname.split("/").pop());
  return { id: "", url: pathname, path: root ? `${root}/${rel(pathname)}` : rel(pathname), name, dir: "", title: "", kind: /\.html?$/i.test(pathname) ? "html" : "md", state: "ok" };
}

async function openDoc(d, { line = 0, seqs = [], push = false, hash = "" } = {}) {
  if (d.state !== "ok" || !d.url) { toast(`열 수 없습니다: ${docState(d) || "주소 없음"}`); return; }
  if (ONLY_TL) { // 뗀 타임라인 창에는 그림 자리가 없다: 문서만 새 창으로
    popDoc(d, { line, seqs });
    return;
  }
  if (!docView) { const act = document.activeElement; docView = { stack: [], opener: act, openerDoc: act?.closest?.("#docs-body .drow")?.dataset.doc }; }
  else if (push && docView.doc) docView.stack.push({ doc: docView.doc, top: $("dv-scroll").scrollTop });
  else if (!push) docView.stack = [];
  docView.doc = d;
  docView.text = null;
  docView.dirty = false;
  $("doc-view").hidden = false;
  $("canvas-wrap").classList.add("doc-open");
  $("canvas-scroll").inert = true; // 덮인 그림 상자로 Tab 이 가지 않게
  fillDocBar();
  markDocSeen(d);
  renderDocs();
  // 초점: 처음 열면 머리 줄(새 창에서는 본문), 링크로 옮겨 가면 본문(눌렀던 링크는 다시 그리면 사라진다)
  (push || ONLY_DOC ? $("dv-scroll") : $("dv-canvas")).focus({ preventScroll: true });
  await loadDoc({ line, seqs, hash, ask: ++docAsk });
}
// 문서만 띄운 새 창. 같은 창을 다시 쓰고(해시가 바뀌면 그 창이 다시 연다) 앞으로 가져온다
function popDoc(d, { line = 0, seqs = [] } = {}) {
  const w = window.open(`/?only=doc#s=${encodeURIComponent(state.sid)}&u=${encodeURIComponent(d.url)}${line ? `&line=${line}` : ""}${seqs.length ? `&seqs=${seqs.join(",")}` : ""}`, `atv-doc-${state.sid}`, "popup,width=960,height=1000");
  w?.focus();
}
function fillDocBar() {
  const d = docView.doc;
  $("dv-title").textContent = d.title || d.name;
  $("dv-path").textContent = d.path;
  $("dv-path").title = d.path;
  $("dv-back").hidden = !docView.stack.length;
  $("dv-canvas-dot").hidden = !docView.dirty;
  $("dv-replay").hidden = !state.replay;
  const scene = viewScene(), cwd = scene.meta.cwd;
  const seqs = scene.timeline.filter((e) => e.type === "fact" && e.f === "edit" && e.diff && normPath(e.path, cwd) === d.path).map((e) => e.seq);
  $("dv-diff").hidden = !seqs.length;
  $("dv-diff").dataset.seqs = seqs.join(",");
  $("dv-pop").hidden = ONLY_DOC;
}
function docNote(text) {
  $("dv-note").textContent = text || "";
  $("dv-note").hidden = !text;
}
// 다시 그려도 읽던 자리를 지킨다: 화면 맨 위보다 위에 있는 가장 가까운 제목과 그 아래로 내려온 거리
const offTop = (e) => e.getBoundingClientRect().top - $("dv-scroll").getBoundingClientRect().top + $("dv-scroll").scrollTop;
function scrollAnchor() {
  const sc = $("dv-scroll");
  let at = null;
  for (const h of $("dv-article").querySelectorAll("[data-slug]")) { if (offTop(h) <= sc.scrollTop + 4) at = h; else break; }
  return { top: sc.scrollTop, ...(at && { slug: at.dataset.slug, delta: sc.scrollTop - offTop(at) }) }; // 제목이 바뀌면 같은 높이로
}
function restoreAnchor(a) {
  const sc = $("dv-scroll"), h = a.slug && $("dv-article").querySelector(`[data-slug="${CSS.escape(a.slug)}"]`);
  sc.scrollTop = h ? offTop(h) + a.delta : a.top || 0;
}
// keep: 같은 문서를 다시 읽는다(고쳐졌을 때·창으로 돌아왔을 때). 글이 같으면 그대로 둔다
async function loadDoc({ line = 0, seqs = [], hash = "", ask, keep = false }) {
  const d = docView.doc, art = $("dv-article"), frame = $("dv-frame"), sc = $("dv-scroll");
  if (!keep) docNote("");
  if (d.kind === "html") {
    art.hidden = true;
    art.replaceChildren();
    frame.hidden = false;
    $("dv-toc").hidden = true;
    $("dv-tocbox").hidden = true;
    // 다시 읽기는 글이 바뀌었을 때만(다시 읽으면 html 은 처음 자리로 간다. 격리 틀 안의 스크롤은 화판이 읽지 못한다)
    let text = null;
    try { const r = await fetch(d.url, { cache: "no-store" }); if (r.ok) text = await r.text(); } catch { /* 틀이 알아서 오류를 보인다 */ }
    if (ask !== docAsk || (keep && text !== null && text === docView.text)) return;
    docView.text = text;
    frame.src = d.url + (hash || "");
    return;
  }
  frame.hidden = true;
  frame.removeAttribute("src");
  art.hidden = false;
  let text;
  try {
    const r = await fetch(d.url, { cache: "no-store" });
    if (!r.ok) throw new Error(r.status === 413 ? "파일이 2MB 가 넘어 열지 않습니다" : r.status === 404 ? "파일을 찾지 못했습니다(지웠거나 옮겼을 수 있습니다)" : `읽지 못했습니다(${r.status})`);
    text = await r.text();
  } catch (e) {
    if (ask !== docAsk) return;
    docNote(e.message);
    if (!keep) art.replaceChildren();
    return;
  }
  if (ask !== docAsk || (keep && text === docView.text)) return;
  // 따로 그린 뒤 이 요청이 아직 마지막일 때만 바꿔 넣는다(늦게 끝난 앞 그리기가 새 문서를 덮지 않게)
  const box = document.createElement("article");
  let heads;
  try {
    heads = await renderMd(box, text, { docUrl: d.url, mermaidSvg: canvas.mermaidSvg });
  } catch (e) {
    box.replaceChildren(el("pre", "md-raw", text));
    heads = [];
    if (ask === docAsk) docNote(`md 를 그리지 못해 원문을 보입니다: ${e.message}`);
  }
  if (ask !== docAsk) return;
  const anchor = keep ? scrollAnchor() : null;
  docView.text = text;
  art.replaceChildren(...box.childNodes);
  docView.heads = heads;
  if (!d.title && docView.heads[0]) $("dv-title").textContent = docView.heads[0].text;
  renderToc();
  if (anchor) restoreAnchor(anchor); else sc.scrollTop = 0;
  const h = hash && art.querySelector(`[data-slug="${CSS.escape(decodeHash(hash))}"]`);
  if (h) sc.scrollTop = offTop(h) - 8;
  if (line) {
    const b = blocksAt(art, [line])[0];
    if (b) { sc.scrollTop = offTop(b) - 8; b.classList.add("chg"); }
  }
  if (seqs.length) await markSeqs(seqs, { scroll: !keep, ask });
}
const decodeHash = (h) => { let s = h.replace(/^#/, ""); try { s = decodeURIComponent(s); } catch { /* 그대로 */ } return s.toLowerCase(); };
// 그 수정들(seq, 타임라인에서 한 줄로 묶인 것)이 바꾼 문단에 색 띠를 달고, 처음 연 것이면 첫 문단으로 옮겨 간다.
// 바뀐 줄은 서버가 기록 파일에서 준다. 묶인 수정의 줄 번호는 그때그때의 파일 기준이라 합친 것은 대강이다
async function markSeqs(seqs, { scroll, ask }) {
  let diffs = null;
  try {
    const r = await fetch(`/api/sessions/${encodeURIComponent(state.sid)}/diff?seq=${seqs.join(",")}`);
    if (r.ok) diffs = (await r.json()).diffs || null;
  } catch { /* 아래에서 알린다 */ }
  if (ask !== docAsk) return;
  const got = seqs.map((q) => diffs?.[q]).filter((x) => typeof x === "string");
  const lines = new Set();
  for (const t of got) for (const n of changedLines(t) || []) lines.add(n);
  const blocks = blocksAt($("dv-article"), lines);
  if (!blocks.length) { if (scroll) docNote(!got.length ? "이 수정의 바뀐 줄이 남아 있지 않아 바뀐 곳을 표시하지 못했습니다." : "바뀐 곳을 문단에 맞추지 못했습니다. 「바뀐 줄」 로 보세요."); return; }
  for (const b of blocks) b.classList.add("chg");
  if (scroll) $("dv-scroll").scrollTop = offTop(blocks[0]) - 8;
}
function renderToc() {
  const heads = docView.heads || [], box = $("dv-tocbox"), btn = $("dv-toc");
  btn.hidden = heads.length < 3;
  if (heads.length < 3) { box.hidden = true; return; }
  const pref = store.get("atv.docToc");
  const on = pref === null ? $("dv-main").clientWidth >= 860 : pref === "1";
  box.hidden = !on;
  btn.setAttribute("aria-expanded", String(on));
  const top = Math.min(...heads.map((h) => h.level));
  box.replaceChildren(...heads.map((h, i) => {
    const b = el("button", `toc l${h.level - top}`, h.text);
    b.type = "button";
    b.dataset.i = i;
    return b;
  }));
  markToc();
}
// 읽는 자리의 제목을 목차에서 굵게
function markToc() {
  const heads = docView?.heads || [], sc = $("dv-scroll");
  let cur = 0;
  heads.forEach((h, i) => { if (offTop(h.el) <= sc.scrollTop + 24) cur = i; });
  for (const b of $("dv-tocbox").children) b.classList.toggle("cur", Number(b.dataset.i) === cur);
}
let tocRaf = 0;
$("dv-scroll").addEventListener("scroll", () => { if (!tocRaf) tocRaf = requestAnimationFrame(() => { tocRaf = 0; if (docView) markToc(); }); });
$("dv-tocbox").addEventListener("click", (ev) => {
  const b = ev.target.closest("button.toc");
  const h = b && docView?.heads?.[Number(b.dataset.i)];
  if (h) $("dv-scroll").scrollTop = offTop(h.el) - 8;
});
$("dv-toc").addEventListener("click", () => {
  const on = $("dv-tocbox").hidden;
  store.set("atv.docToc", on ? "1" : "0");
  renderToc();
});
// 문서 안 링크: 같은 저장소의 md·html 은 문서 창 안에서(◀ 뒤로), 바깥 주소는 새 탭, 제목 앵커는 그 자리로
// (SVG 안의 링크는 xlink:href 일 수 있고 target 을 바꿀 수 없으므로, 기본 이동을 먼저 막고 새 탭은 직접 연다)
$("dv-article").addEventListener("click", (ev) => {
  const a = ev.target.closest("a");
  if (!a || !docView) return;
  const href = a.getAttribute("href") ?? a.getAttributeNS("http://www.w3.org/1999/xlink", "href");
  if (href === null) return;
  ev.preventDefault();
  if (href.startsWith("#")) {
    const h = $("dv-article").querySelector(`[data-slug="${CSS.escape(decodeHash(href))}"]`);
    if (h) $("dv-scroll").scrollTop = offTop(h) - 8;
    return;
  }
  let u;
  try { u = new URL(href, new URL(docView.doc.url, location.origin)); } catch { return; }
  if ((u.protocol === "http:" || u.protocol === "https:") && u.origin !== location.origin) { window.open(u.href, "_blank", "noopener,noreferrer"); return; }
  openLinkedPath(u.origin === location.origin ? u.pathname : "", u.hash);
});
// 문서 창 안의 링크(md 본문, html 의 중계 알림): 같은 열쇠 아래의 md·html 만 문서 창 안에서 연다
function openLinkedPath(pathname, hash = "") {
  const scope = docView.doc.url.split("/").slice(0, 3).join("/") + "/";
  if (pathname.startsWith(scope) && DOC_RE.test(pathname)) return openDoc(linkedDoc(pathname), { push: true, hash });
  toast("이 문서의 저장소 밖이거나 문서 창에서 열 수 없는 파일입니다");
}
// html 격리 틀의 중계(lib/docs.js RELAY): 그 틀이 보낸 것만 받는다
addEventListener("message", (ev) => {
  if (!docView || ev.source !== $("dv-frame").contentWindow || !isObj(ev.data)) return;
  if (ev.data.atv === "esc") closeDoc();
  else if (ev.data.atv === "open" && typeof ev.data.path === "string") openLinkedPath(ev.data.path, typeof ev.data.hash === "string" ? ev.data.hash : "");
});
function closeDoc(restore = true) {
  if (!docView) return;
  const back = docView.opener, backDoc = docView.openerDoc;
  docAsk++;
  docView = null;
  $("doc-view").hidden = true;
  $("canvas-wrap").classList.remove("doc-open");
  $("canvas-scroll").inert = false;
  $("dv-frame").removeAttribute("src");
  $("dv-article").replaceChildren();
  docNote("");
  if (ONLY_DOC) { window.close(); return; }
  renderDocs();
  queueRender("view"); // 문서에 덮였던 판서를 본 것으로 적는다
  // 문서 줄은 다시 만들어지므로 같은 문서의 줄을 찾아 돌아간다
  const row = backDoc && $("docs-body").querySelector(`.drow[data-doc="${CSS.escape(backDoc)}"] .dopen`);
  if (restore) (row || (back?.isConnected && back !== document.body ? back : $("canvas-scroll"))).focus?.();
}
$("dv-canvas").addEventListener("click", () => closeDoc());
$("dv-close").addEventListener("click", () => closeDoc());
$("dv-back").addEventListener("click", () => {
  const prev = docView?.stack.pop();
  if (!prev) return;
  docView.doc = prev.doc;
  docView.text = null;
  fillDocBar();
  $("dv-scroll").focus({ preventScroll: true });
  loadDoc({ ask: ++docAsk }).then(() => { if (docView?.doc === prev.doc) $("dv-scroll").scrollTop = prev.top; });
});
$("dv-diff").addEventListener("click", (ev) => openDiff(ev.currentTarget.dataset.seqs.split(",").map(Number), docView.doc.path));
$("dv-copy").addEventListener("click", () => copyRef(docView.doc.path));
$("dv-pop").addEventListener("click", () => popDoc(docView.doc));
$("doc-view").addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape" || document.querySelector("dialog[open]")) return;
  ev.preventDefault();
  closeDoc();
});
// 창으로 돌아오면 연 문서와 목록을 다시 본다(화판 밖에서 고친 파일)
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !state.sid) return;
  queueDocs(0);
  if (docView) loadDoc({ ask: ++docAsk, keep: true });
});
// 실시간 변경 하나: 연 문서를 고쳤으면 읽던 자리를 지켜 다시 그리고, 그림이 바뀌었으면 「← 그림으로」 에 점을 단다
function docOnRes(res) {
  if (docRes(res)) queueDocs();
  if (!docView) return;
  const cwd = state.scene.meta.cwd;
  const hit = res.find((r) => r.k === "tl" && r.v?.f === "edit" && normPath(r.v.path || "", cwd) === docView.doc.path);
  if (hit) {
    markDocSeen({ id: docView.doc.id, t: Date.now() }); // 보고 있는 문서의 새 변경은 읽은 것으로
    fillDocBar();
    loadDoc({ ask: ++docAsk, keep: true, seqs: hit.v.diff ? [hit.v.seq] : [] });
  }
  if (res.some((r) => (r.k === "put" && r.v?.kind !== "step") || r.k === "del")) { docView.dirty = true; $("dv-canvas-dot").hidden = false; }
}

// ---- 설정: 프로젝트에 넣는 신호와 이어받기 문구, 지난 세션 정리, 수정 diff 보관 크기 ----
const SIGNALS = ["thread", "phrase", "claude", "repo"]; // 서버 lib/scene.js 의 SIGNALS 와 같다
const settings = $("settings");
// 슬라이더 값이 곧 KB 다(0~512, 16KB 단위, 서버 lib/scene.js 의 DIFF_KB_* 와 같음)
const diffLabel = () => {
  const kb = Number($("cfg-diff").value), text = kb ? `${kb}KB${kb === 16 ? "(기본)" : ""}` : "끔";
  $("cfg-diff-val").textContent = text;
  $("cfg-diff").setAttribute("aria-valuetext", text);
};
$("cfg-diff").addEventListener("input", diffLabel);
$("settings-open").addEventListener("click", () => {
  const r = state.config.resume;
  for (const k of SIGNALS) $(`sig-${k}`).checked = state.config.signals?.[k] !== false;
  $("cfg-phrase").value = r?.phrase || "";
  $("cfg-doc").value = r?.doc || "";
  $("cfg-trash").value = state.config.trashDays ?? "";
  $("cfg-diff").value = String(state.config.diffKB ?? 16);
  diffLabel();
  settings.showModal();
  $("sig-thread").focus();
});
$("settings-close").addEventListener("click", () => settings.close());
$("settings-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const phrase = $("cfg-phrase").value.trim(), doc = $("cfg-doc").value.trim(), days = $("cfg-trash").value.trim();
  const signals = Object.fromEntries(SIGNALS.map((k) => [k, $(`sig-${k}`).checked]));
  const out = await boardOp({ op: "config-set", resume: phrase ? { phrase, doc } : null, signals, trashDays: days ? Number(days) : null, diffKB: Number($("cfg-diff").value) });
  if (!out.ok) return;
  settings.close();
  toast(out.msg);
});

// 다른 창(뗀 타임라인)에서 테마를 바꾸면 따라간다
window.addEventListener("storage", (ev) => { if (ev.key === "atv.theme") { applyTheme(ev.newValue || ""); canvas.invalidate(); queueRender("view"); } });
// 테마가 자동이면 시스템 설정을 따른다. 판서와 Mermaid 는 색을 직접 칠하므로 다시 그린다
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (!document.documentElement.dataset.theme) canvas.invalidate(); queueRender("view"); });

// 타임라인·계획의 위치 복사
side.addEventListener("click", (ev) => {
  const tag = ev.target.closest("button.atag");
  if (tag) return setTlAgent(tag.dataset.agent);
  const hit = ev.target.closest("[data-ref]");
  if (hit) copyRef(hit.dataset.ref);
});

// 걸린 시간·「멈춘 듯」 표시를 1초마다 고친다(그림은 다시 그리지 않는다)
setInterval(() => {
  if (!state.sid) return;
  const scene = viewScene(), now = viewNow();
  renderTop(scene, now);
  renderPlan(scene, now);
  if (Object.values(scene.runs).some((r) => r.state === "running" || r.state === "wait")) renderTimeline(scene, now);
}, 1000);

// 세션을 바꿀 때: 그 세션에 쓰던 이름 고치기와 보내기 창을 닫는다. 보내기 창에 쓰던 글은 비운다
function leaveSession() {
  if (!$("name-form").hidden) { $("name-form").hidden = true; $("sess-name").hidden = false; }
  bandUi.open = false; // 띠 펼침은 그 세션에서만(다른 세션은 접힌 채로 연다)
  closeComposer(false); // 쓰던 글은 그 받는 곳의 글로 남는다
  hideAsk(true);
}

// ---- 세션 이름 ----
$("sess-name").addEventListener("click", () => {
  const s = state.sessions.get(state.sid);
  if (!s) return;
  $("name-input").value = s.name || "";
  $("name-input").placeholder = s.ai || s.title || "이름";
  $("name-form").hidden = false;
  $("sess-name").hidden = true;
  $("name-input").focus();
});
const closeName = () => { $("name-form").hidden = true; queueRender(); };
$("name-cancel").addEventListener("click", closeName);
$("name-input").addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeName(); });
$("name-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const sid = state.sid;
  closeName();
  // 세션 이름은 비우면 Claude Code 이름·자동 요약 제목·첫 입력으로 돌아간다
  if (sid) await boardOp({ op: "rename", sid, name: $("name-input").value });
});

// ---- 프로젝트 만들기·옮기기 ----
// 목록은 이어진 대화를 한 줄로 보이므로 프로젝트도 그 대화들 모두에 함께 정한다(서버가 한 번에 바꾼다).
// 빨리 두 번 옮겨도 고른 차례대로 처리되게 줄을 세운다
let projChain = Promise.resolve();
const queueProjects = (job) => { projChain = projChain.then(job, job); return projChain; };
// 서버는 한 번에 50개까지 받는다. 그보다 긴 대화 줄(몇 주 이어진 /clear·이어받기)은 나눠 보낸다
async function setThreadProject(sid, pid) {
  const ids = threadOf(sid).map((x) => x.id);
  for (let i = 0; i < ids.length; i += 50) if (!(await boardOp({ op: "proj-set", sids: ids.slice(i, i + 50), pid })).ok) return;
}
const moveThread = (sid, pid) => queueProjects(() => setThreadProject(sid, pid));
$("group-add").addEventListener("click", () => {
  if (layout.foldLeft) { layout.foldLeft = false; applyLayout(); saveLayout(); }
  const holder = el("span");
  $("sess-body").prepend(holder);
  inlineEdit(holder, "", (name) => queueProjects(() => boardOp({ op: "proj-new", name })), $("group-add")); // 닫히면 목록을 새로 그린다
});

// 「⋯」 메뉴: 끌기를 쓸 수 없을 때(키보드) 같은 일을 한다. 방향키로 고르고 Enter, Esc 로 닫는다
const gmenu = $("group-menu");
// 메뉴를 연 단추를 찾는 함수. 메뉴가 열린 동안 목록이 다시 그려져도 닫을 때 그 단추를 다시 찾아 초점을 돌려준다
let gmenuBack = null;
function showMenu(anchor, back, items, label = "메시지·프로젝트·지우기") {
  gmenu.replaceChildren(...items);
  gmenu.setAttribute("aria-label", label);
  gmenuBack = back;
  anchor.setAttribute("aria-expanded", "true");
  gmenu.hidden = false;
  const r = anchor.getBoundingClientRect();
  gmenu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - gmenu.offsetWidth - 8))}px`;
  gmenu.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - gmenu.offsetHeight - 8))}px`;
}
function openGroupMenu(sid, anchor) {
  const cur = projOf(sid) || "";
  const item = (label, checked, run) => {
    const b = el("button", "gm-item", label);
    b.type = "button";
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(checked));
    b.addEventListener("click", run);
    return b;
  };
  const named = Object.entries(state.projects.projects).sort((a, b) => !!a[1].done - !!b[1].done || a[1].name.localeCompare(b[1].name));
  const items = [
    ...named.map(([pid, g]) => item(g.done ? `${g.name} (끝)` : g.name, cur === pid, () => { closeGroupMenu(); moveThread(sid, pid); })),
    item("프로젝트 없음", !cur, () => { closeGroupMenu(); moveThread(sid, null); }),
  ];
  const make = el("button", "gm-item", "새 프로젝트…");
  make.type = "button";
  make.setAttribute("role", "menuitem");
  make.addEventListener("click", () => inlineEdit(make, "", (name) => {
    closeGroupMenu();
    queueProjects(async () => {
      const out = await boardOp({ op: "proj-new", name });
      if (out.ok) await setThreadProject(sid, out.pid);
    });
  }));
  // 맨 위 「프로젝트 …」·「프로젝트 없음」 단추에서 열면 그 단추로, 목록 줄에서 열면 그 줄의 ⋯ 로 초점을 돌려준다
  const back = anchor.id ? () => anchor : () => $("sess-body").querySelector(`.smenu[data-sid="${CSS.escape(sid)}"]`);
  showMenu(anchor, back, [messageItem(sid), el("hr", "gm-sep"), el("div", "gm-title", "프로젝트로 옮기기"), ...items, make, el("hr", "gm-sep"), deleteItem(sid)]);
  (gmenu.querySelector('[aria-checked="true"]') || items[0]).focus();
}
// 프로젝트 머리의 ⋯: 이름 바꾸기, 끝으로 표시·다시 진행, 지우기(대화는 남김), 끝난 대화까지 지우기(둘 다 두 번 눌러야 한다)
function openProjectMenu(pid, anchor) {
  const pr = state.projects.projects[pid];
  const item = (label, run, cls = "") => {
    const b = el("button", `gm-item ${cls}`.trim(), label);
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.addEventListener("click", run);
    return b;
  };
  const rename = item("이름 바꾸기…", () => inlineEdit(rename, pr.name, (name) => { closeGroupMenu(); boardOp({ op: "proj-rename", pid, name }); }));
  // 순서 옮기기(끌기의 키보드 길): 화면에 보이는 같은 쪽 이웃 프로젝트의 앞·뒤로
  const near = [...$("sess-body").querySelectorAll(".gsec[data-pid]")].map((s) => s.dataset.pid).filter((p) => !!state.projects.projects[p]?.done === !!pr.done);
  const at = near.indexOf(pid);
  // 갈 곳이 없으면 aria-disabled 로 끈다(disabled 는 초점을 받지 못해 방향키 이동이 그 자리에서 막힌다)
  const shift = (label, to, after) => {
    if (!to) { const b = item(label, () => {}); b.setAttribute("aria-disabled", "true"); return b; }
    return item(label, () => { closeGroupMenu(); moveProject(pid, to, after); });
  };
  const up = shift("위로 옮기기", at > 0 && near[at - 1], false);
  const down = shift("아래로 옮기기", at >= 0 && near[at + 1], true);
  const done = item(pr.done ? "다시 진행으로 두기" : "끝으로 표시", () => { closeGroupMenu(); boardOp({ op: "proj-done", pid, done: !pr.done }); });
  // 저장소 신호에 쓸 저장소 고르기: 후보(그 프로젝트 대화들이 고친 저장소와 지금 등록한 것)를 켜기 칸으로 보이고 「저장」 으로 한 번에 바꾼다
  const repos = item("저장소…", async () => {
    const out = await boardOp({ op: "proj-repo-list", pid });
    if (!out.ok || gmenu.hidden) return;
    const boxes = out.repos.map((r) => {
      const b = item(r.n ? `${r.name} · 대화 ${r.n}` : r.name, () => b.setAttribute("aria-checked", String(b.getAttribute("aria-checked") !== "true")));
      b.setAttribute("role", "menuitemcheckbox");
      b.setAttribute("aria-checked", String(r.on));
      b.title = r.repo;
      b.dataset.repo = r.repo;
      return b;
    });
    const save = item("저장", async () => {
      const picked = boxes.filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.dataset.repo);
      if (picked.length > 8) { toast("저장소는 8개까지 고를 수 있습니다"); return; } // 서버 MAX_REPOS 와 같다. 고른 칸을 남긴다
      closeGroupMenu();
      const r = await boardOp({ op: "proj-repos", pid, repos: picked });
      if (r.ok) toast(r.msg);
    });
    const hint = el("div", "gm-hint", boxes.length ? "고른 저장소의 파일을 고친 대화가 이 프로젝트에 듭니다(아직 프로젝트가 없는 대화만, 설정의 「저장소」 신호)" : "이 프로젝트의 대화가 고친 저장소가 아직 없습니다");
    showMenu(anchor, () => $("sess-body").querySelector(`.pmenu[data-pid="${CSS.escape(pid)}"]`), [el("div", "gm-title", `${pr.name} · 저장소`), hint, ...boxes, el("hr", "gm-sep"), save], "저장소");
    (boxes[0] || save).focus();
  });
  const drop = item("지우기", () => {
    if (!drop.classList.contains("armed")) { drop.classList.add("armed"); drop.textContent = "한 번 더 누르면 지웁니다(대화는 남습니다)"; return; }
    closeGroupMenu();
    boardOp({ op: "proj-drop", pid });
  }, "gm-del");
  drop.title = "프로젝트를 지웁니다. 대화는 「프로젝트 없음」 으로 갑니다";
  // 끝난 대화까지: 서버가 받은 때의 소속으로 끝난 대화를 휴지통으로 옮기고 프로젝트를 지운다(한 번에, 일부만 되면 프로젝트는 남는다).
  // 진행 중인 대화는 「프로젝트 없음」 으로 남는다. 여기 수는 안내일 뿐이다
  const ended = () => [...state.sessions.values()].filter((s) => projOf(s.id) === pid && s.status === "ended").length;
  const purge = item(`끝난 대화까지 지우기(${ended()}개)`, async () => {
    if (!purge.classList.contains("armed")) { purge.classList.add("armed"); purge.textContent = `한 번 더 누르면 프로젝트와 끝난 대화 ${ended()}개를 지웁니다`; return; }
    closeGroupMenu();
    const out = await boardOp({ op: "proj-purge", pid });
    if (out.ok) toast(out.msg);
  }, "gm-del");
  purge.title = "프로젝트와 그 안의 끝난 대화를 지웁니다. 진행 중인 대화는 「프로젝트 없음」 으로 가고, 지운 기록은 상태 폴더의 trash 에 30일 동안 남습니다";
  showMenu(anchor, () => $("sess-body").querySelector(`.pmenu[data-pid="${CSS.escape(pid)}"]`), [el("div", "gm-title", pr.name), rename, up, down, done, repos, el("hr", "gm-sep"), drop, purge]);
  rename.focus();
}
// 지난 세션 머리의 ⋯: 그 묶음의 지난 세션(이어진 대화 포함, 끝난 것만)을 모두 휴지통으로. 두 번 눌러야 지운다
function openPastMenu(key, past, anchor) {
  const ids = () => [...new Set(past.flatMap((t) => threadOf(t[0].id, true)).filter((s) => s.status === "ended" && state.sessions.has(s.id)).map((s) => s.id))];
  const b = el("button", "gm-item gm-del", `지난 세션 모두 지우기(${past.length}줄)`);
  b.type = "button";
  b.setAttribute("role", "menuitem");
  b.title = "이 묶음의 지난 세션을 목록과 화판에서 지웁니다. 기록은 상태 폴더의 trash 에 30일 동안 남습니다";
  b.addEventListener("click", async () => {
    if (!b.classList.contains("armed")) { b.classList.add("armed"); b.textContent = `한 번 더 누르면 지난 세션 ${past.length}줄을 지웁니다`; return; }
    closeGroupMenu();
    const all = ids();
    let n = 0;
    for (let i = 0; i < all.length; i += 500) {
      const out = await boardOp({ op: "sess-delete", sids: all.slice(i, i + 500) });
      if (!out.ok) return;
      n += out.gone.length;
    }
    toast(`지난 세션의 대화 ${n}개를 지웠습니다`);
  });
  showMenu(anchor, () => $("sess-body").querySelector(`.pmenu[data-past="${CSS.escape(key)}"]`), [el("div", "gm-title", "지난 세션"), b], "지난 세션");
  b.focus();
}
// 「메시지 보내기…」: 보던 화면을 바꾸지 않고 그 줄의 대화(대표 = 진행 중인 것 먼저)에 보내기 창을 줄 아래에 연다
function messageItem(sid) {
  const b = el("button", "gm-item", "메시지 보내기…");
  b.type = "button";
  b.setAttribute("role", "menuitem");
  const s = state.sessions.get(sid);
  b.prepend(icon(agentLogo(s), "logo"));
  if (!s || s.status === "ended") {
    b.setAttribute("aria-disabled", "true");
    b.title = "끝난 대화에는 보낼 수 없습니다";
    return b;
  }
  b.title = `이 세션의 ${agentName(s)} 에 의견·지시를 보냅니다. 보던 화면은 그대로입니다`;
  b.addEventListener("click", () => {
    closeGroupMenu(false);
    openComposer({
      sid, target: null,
      anchor: () => $("sess-body").querySelector(`.sess[data-sid="${CSS.escape(sid)}"]`)?.parentElement,
      back: () => $("sess-body").querySelector(`.smenu[data-sid="${CSS.escape(sid)}"]`),
    });
  });
  return b;
}
// 「지우기」: 그 줄의 끝난 대화와 쉬는 Codex 앱 대화를 지운다(진행 중인 대화는 남는다). 한 번 누르면 글이 바뀌고, 한 번 더 누르면 지운다.
// 꺼짐은 disabled 대신 aria-disabled 로 둔다(disabled 는 초점을 받지 못해 방향키 이동이 그 자리에서 막힌다)
function deleteItem(sid) {
  const thread = threadOf(sid, true), ids = thread.filter((x) => x.drop ?? x.status === "ended").map((x) => x.id);
  const live = thread.length - ids.length, idle = thread.some((x) => x.idleApp);
  const b = el("button", "gm-item gm-del", live && ids.length ? `지우기(${idle ? "지울 수 있는" : "끝난"} 대화 ${ids.length}개만)` : "지우기");
  b.type = "button";
  b.setAttribute("role", "menuitem");
  if (!ids.length) {
    b.setAttribute("aria-disabled", "true");
    b.title = "진행 중인 대화는 지울 수 없습니다. 끝난 뒤에 지우세요(Codex 앱 대화는 쉬는 중이 되면 지울 수 있습니다)";
    return b;
  }
  b.title = idle
    ? "이 줄의 대화를 목록과 화판에서 지웁니다. Codex 앱(VS Code·데스크톱 앱) 대화는 끝났는지 알 수 없어 쉬는 중이어도 지웁니다. 그 대화에서 다시 일하면 목록에 다시 나타납니다. 기록은 상태 폴더의 trash 에 30일 동안 남습니다"
    : "이 줄의 끝난 대화를 목록과 화판에서 지웁니다. 기록은 상태 폴더의 trash 에 30일 동안 남습니다";
  b.addEventListener("click", async () => {
    if (!b.classList.contains("armed")) {
      b.classList.add("armed");
      b.textContent = `한 번 더 누르면 지웁니다(대화 ${ids.length}개)`;
      return;
    }
    closeGroupMenu();
    let n = 0;
    for (let i = 0; i < ids.length; i += 50) {
      const out = await boardOp({ op: "sess-delete", sids: ids.slice(i, i + 50) });
      if (!out.ok) return;
      n += out.gone.length;
    }
    toast(`대화 ${n}개를 지웠습니다`);
  });
  return b;
}
// 머리줄 「정렬」: 줄 순서 하나를 고르고, 끝난 세션 숨기기를 켜고 끈다(이 브라우저에 기억)
function sortLabel() {
  $("sess-sort").textContent = `${SORTS[sessSort()]} ▾`;
  $("sess-sort").setAttribute("aria-label", `정렬: ${SORTS[sessSort()]}${hideEnded() ? ", 끝난 세션 숨김" : ""}`);
}
$("sess-sort").addEventListener("click", () => {
  const anchor = $("sess-sort");
  const pick = (label, role, checked, run) => {
    const b = el("button", "gm-item", label);
    b.type = "button";
    b.setAttribute("role", role);
    b.setAttribute("aria-checked", String(checked));
    b.addEventListener("click", () => { run(); closeGroupMenu(); sortLabel(); queueRender(); });
    return b;
  };
  const sorts = Object.entries(SORTS).map(([k, label]) => pick(label, "menuitemradio", sessSort() === k, () => store.set("atv.sessSort", k)));
  sorts[0].title = "새로 시작한 줄이 위에 오고, 그 뒤로는 자리가 바뀌지 않습니다(/clear·이어받기로 이어진 대화는 처음 대화의 자리에 붙습니다)";
  sorts[1].title = "입력이 필요한 대화가 맨 위, 끝난 대화가 아래, 나머지는 최근에 움직인 순서입니다(일할 때마다 자리가 바뀝니다)";
  sorts[2].title = "이름 가나다순입니다";
  const hide = pick("끝난 세션 숨기기", "menuitemcheckbox", hideEnded(), () => store.set("atv.hideEnded", hideEnded() ? "0" : "1"));
  showMenu(anchor, () => anchor, [el("div", "gm-title", "정렬"), ...sorts, el("hr", "gm-sep"), hide], "정렬");
  (gmenu.querySelector('[aria-checked="true"]') || sorts[0]).focus();
});
sortLabel();
function closeGroupMenu(back = true) {
  if (gmenu.hidden) return;
  gmenu.hidden = true;
  const btn = gmenuBack?.();
  btn?.setAttribute("aria-expanded", "false");
  if (back) btn?.focus();
  gmenuBack = null;
}
gmenu.addEventListener("keydown", (ev) => {
  if (ev.target instanceof HTMLInputElement) return; // 새 프로젝트 이름을 쓰는 중
  const items = [...gmenu.querySelectorAll(".gm-item")], i = items.indexOf(document.activeElement);
  if (ev.key === "Escape") { ev.preventDefault(); closeGroupMenu(); }
  else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    ev.preventDefault();
    items[(i + (ev.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus();
  }
});
document.addEventListener("pointerdown", (ev) => { if (!gmenu.hidden && !gmenu.contains(ev.target)) closeGroupMenu(false); });

// ---- Claude 에 보내기 ----
// 보내기 창 하나를 그림의 상자·계획의 단계 옆(말풍선), 세션 줄 아래(⋯ 「메시지 보내기…」), 맨 위 단추 아래에 띄운다.
// ask = { sid, target, anchor, back }: 받는 세션, 대상 부품·단계 id(없으면 세션 전체), 창을 붙일 요소와 닫을 때 초점을
// 돌려줄 요소를 찾는 함수. 목록·계획·그림은 사건마다 다시 그려지므로 요소 대신 찾는 함수를 둔다
const composer = $("composer");
// ask.key: 초안 자리(받는 세션·대상), ask.cid: 이 창에서 보낼 글의 번호, ask.typed: 이 창에서 글을 고쳤는가
let ask = null;
let sending = false; // 보내는 요청을 기다리는 중(그사이 Enter 를 또 눌러도 한 번만 보낸다)

// ---- 쓰다 둔 글·모은 글 저장 ----
// 탭이나 브라우저를 닫아도 남도록 localStorage 한 곳(atv.compose)에 { v: 1, basket: { sid, items }, drafts } 로 둔다.
// 초안은 받는 곳(세션·대상)마다 따로 둔다(다른 대상의 창에 남아 엉뚱한 곳으로 보내지 않게). 모든 탭이 같이 쓰므로
// 바꿀 때는 Web Lock 안에서 최신값을 읽어 고친 뒤 쓰고, 다른 탭은 storage 사건으로 다시 읽는다(열린 창의 글은 덮지 않는다).
// 글마다 cid 를 두어 서버가 같은 글을 두 번 받지 않는다(보내는 사이 탭이 닫혀 다시 보내도 한 번만 들어간다).
// 깨졌거나 모르는 판의 값은 덮어쓰지 않고 이 탭에만 둔다. 저장이 안 되면(saved=false) 띠와 보내기 창에 알린다
const COMPOSE_KEY = "atv.compose", MAX_DRAFTS = 50;
const compose = { basket: { sid: null, items: [] }, drafts: {}, broken: false, saved: true };
const draftKey = (a) => `${a.sid} ${a.target || ""}`;
const newCid = () => crypto.randomUUID();
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isMsg = (x) => isObj(x) && typeof x.cid === "string" && (x.kind === "comment" || x.kind === "instruction") && typeof x.text === "string";
// 저장소에서 읽어 메모리를 바꿨으면 true. 읽지 못했거나 깨진 값이면 메모리를 그대로 두고 false
function loadCompose() {
  let raw;
  try { raw = localStorage.getItem(COMPOSE_KEY); } catch { compose.saved = false; return false; }
  try {
    const d = raw === null ? { v: 1 } : JSON.parse(raw);
    if (!isObj(d) || d.v !== 1) throw new Error("모르는 판");
    const b = isObj(d.basket) ? d.basket : {}, items = Array.isArray(b.items) ? b.items.filter(isMsg) : [];
    if (items.length && typeof b.sid !== "string") throw new Error("받는 곳 없는 모은 글");
    compose.basket = { sid: items.length ? b.sid : null, items };
    compose.drafts = Object.fromEntries(Object.entries(isObj(d.drafts) ? d.drafts : {}).filter(([, x]) => isMsg(x)));
    compose.broken = false;
    return true;
  } catch { compose.broken = true; compose.saved = false; return false; }
}
function saveCompose() {
  if (compose.broken) return;
  // 초안은 최근 것 MAX_DRAFTS 개까지만 둔다(끝난 대화의 초안이 쌓이지 않게)
  for (const [k] of Object.entries(compose.drafts).sort((a, b) => (b[1].t || 0) - (a[1].t || 0)).slice(MAX_DRAFTS)) delete compose.drafts[k];
  try {
    localStorage.setItem(COMPOSE_KEY, JSON.stringify({ v: 1, basket: compose.basket, drafts: compose.drafts }));
    compose.saved = true;
  } catch { compose.saved = false; }
}
// fn 으로 고친다. 화면이 바로 쓰도록 메모리에 먼저 고치고, Web Lock 안에서 최신값을 다시 읽어 아직 쓰지 못한 고침을
// 모두 다시 얹은 뒤 쓴다(다른 탭과 겹치지 않게. 없는 브라우저는 바로 한다). 결과는 잠금 안의 것.
// fn 은 compose 만 고치고, 여러 번 불려도 결과가 같아야 한다(다시 읽을 때마다 다시 얹는다)
const unsaved = []; // 아직 저장소에 쓰지 못한 고침: 잠금을 기다리거나 저장이 실패한 것
// 저장소를 다시 읽고 아직 쓰지 못한 고침을 얹는다. 다시 읽기만 하면 이 탭의 고침이 사라진다
function refreshCompose() {
  loadCompose();
  for (const f of unsaved) f(compose);
}
function changeCompose(fn) {
  // 같은 초안 자리를 쓰는 고침은 마지막 것만 둔다(저장이 계속 실패해도 쌓이지 않게)
  if (fn.draft !== undefined) for (let i = unsaved.length - 1; i >= 0; i--) if (unsaved[i].draft === fn.draft) unsaved.splice(i, 1);
  unsaved.push(fn);
  fn(compose);
  renderBasket();
  const run = () => {
    const fresh = loadCompose();
    let out;
    // fn 이 앞선 잠금에서 이미 쓰여 목록에서 빠졌어도 결과를 얻으려고 다시 얹는다(여러 번 불려도 같다)
    for (const f of unsaved.includes(fn) ? unsaved : [...unsaved, fn]) { const r = f(compose); if (f === fn) out = r; }
    saveCompose();
    // 모두 얹어 썼거나, 저장소를 읽지 못해 메모리가 기준이면(얹은 것이 메모리에 남는다) 목록을 비운다
    // (잠금을 기다리는 것도 다시 얹어도 같다)
    if (compose.saved || !fresh) unsaved.length = 0;
    return out;
  };
  const job = navigator.locks?.request ? navigator.locks.request("atv-compose", run) : Promise.resolve().then(run);
  return job.finally(() => { renderBasket(); queueRender(); });
}
addEventListener("storage", (ev) => {
  if (ev.key !== COMPOSE_KEY && ev.key !== null) return;
  refreshCompose();
  renderBasket();
});
loadCompose();
const kindNow = () => composer.querySelector('input[name="c-kind"]:checked').value;
// 쓰는 동안 초안을 저장한다(0.3초 뒤). 글을 고치지 않은 창을 닫을 때는 쓰지 않는다(다른 탭의 초안을 덮지 않게)
let draftTimer = 0;
function saveDraft(now = false) {
  clearTimeout(draftTimer);
  if (!ask || !ask.typed) return;
  const key = ask.key, cid = ask.cid, text = $("c-text").value, kind = kindNow(), t = Date.now();
  // 다시 얹어도 같은 값이 되도록 시각은 여기서 한 번 정한다
  const put = (c) => {
    if (text.trim()) c.drafts[key] = { cid, kind, text, t };
    else if (c.drafts[key]?.cid === cid) delete c.drafts[key];
  };
  put.draft = key;
  // 문서를 떠날 때는 잠금을 기다릴 수 없어 바로 쓴다. 최신값을 다시 읽어 아직 쓰지 못한 고침과 함께 얹는다(다른 탭이
  // 그사이 쓴 것을 옛 메모리로 덮지 않게)
  if (now) { refreshCompose(); put(compose); saveCompose(); } else changeCompose(put);
}
$("c-text").addEventListener("input", () => {
  if (!ask) return;
  ask.typed = true;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 300);
});
composer.addEventListener("change", (ev) => { if (ev.target.name === "c-kind" && ask) { ask.typed = true; saveDraft(); } });

function openComposer(next) {
  if (!composer.hidden) closeComposer(false);
  refreshCompose();
  ask = { ...next, key: draftKey(next), typed: false };
  const d = compose.drafts[ask.key];
  ask.cid = d?.cid || newCid();
  $("c-text").value = d?.text || "";
  if (d) composer.querySelector(`input[name="c-kind"][value="${d.kind}"]`).checked = true;
  composer.hidden = false;
  renderComposer(viewScene(), true);
  $("c-text").focus();
}
function closeComposer(back = true) {
  if (composer.hidden) return;
  saveDraft();
  composer.hidden = true;
  const to = back ? ask.back?.() : null;
  ask = null;
  markTarget();
  to?.focus({ preventScroll: true });
}
$("compose").addEventListener("click", () => {
  if (!composer.hidden && ask && ask.sid === state.sid && !ask.target) return closeComposer();
  if (state.sid) openComposer({ sid: state.sid, target: null, anchor: () => $("compose"), back: () => $("compose") });
});
$("composer-close").addEventListener("click", () => closeComposer());
composer.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeComposer(); });
// Enter 로 보내고 Shift+Enter 로 줄을 바꾼다. 한글을 조합하는 중의 Enter 는 글자를 마무리할 뿐 보내지 않는다
$("c-text").addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter" || ev.shiftKey || ev.isComposing || ev.keyCode === 229) return;
  ev.preventDefault();
  composer.requestSubmit();
});
// 그림의 부품·계획의 단계 이름
const itemName = (it) => (it.kind === "step" ? `단계 · ${it.title}` : `${it.label || it.id}`);
const SEND_HINT = {
  idle: "쉬는 중이라 보내면 바로 깨웁니다.",
  working: "일하는 중이라 이번 차례 안에서 받습니다.",
};
// Codex 는 화판 서버가 codex queue 로 보낸다. 일하는 중이면 이번 차례가 끝난 직후 새 차례로 받는다
const SEND_HINT_CODEX = {
  idle: "쉬는 중이라 보내면 바로 깨웁니다.",
  working: "일하는 중이라 이번 차례가 끝난 뒤 새 차례로 받습니다.",
};
const agentName = (s) => (s?.agent === "codex" ? "Codex" : "Claude");
const agentLogo = (s) => (s?.agent === "codex" ? "logo-codex" : "logo-claude");
function renderComposer(scene, force = false) {
  if (composer.hidden || !ask) return;
  const mine = ask.sid === state.sid;
  // 대상 부품이 지워졌으면 세션 전체로 바꾼다(재생 중이어도 지금 장면으로 본다). 다시 잇는 중(스냅샷 전, seq 0)의
  // 빈 장면으로는 판단하지 않는다. 쓰던 글은 세션 전체 초안이 없을 때만 그 자리로 옮긴다(있는 초안을 덮어쓰지 않게)
  if (ask.target && mine && state.seq && !own(state.scene.items, ask.target)) {
    const from = ask.key, cid = ask.cid;
    ask.target = null;
    const to = draftKey(ask);
    if (!compose.drafts[to]) {
      ask.key = to;
      changeCompose((c) => { if (c.drafts[from]?.cid === cid && !c.drafts[to]) { c.drafts[to] = c.drafts[from]; delete c.drafts[from]; } });
    }
  }
  const s = state.sessions.get(ask.sid);
  const it = ask.target && own(state.scene.items, ask.target);
  $("c-to").textContent = `받는 곳: ${s ? sessName(s) : ask.sid.slice(0, 8)} · ${it ? itemName(it) : "세션 전체"}`;
  const ended = !s || s.status === "ended";
  $("c-send").disabled = sending || ended || (mine && !!state.replay);
  $("c-collect").disabled = $("c-send").disabled;
  const codex = s?.agent === "codex";
  const head = `${agentName(s)} 에 보내기`;
  if ($("c-head").textContent !== head) {
    $("c-head").textContent = head;
    $("composer").setAttribute("aria-label", head);
    setIcon($("composer").querySelector("h2 svg"), agentLogo(s));
  }
  $("c-hint").textContent = (compose.saved ? "" : "저장되지 않음: 이 탭을 닫으면 쓰던 글이 사라집니다. ") + (ended ? "끝난 세션에는 보낼 수 없습니다."
    : codex && s.qerr ? `Codex 에 보내지 못했습니다(${s.qerr}). 다음에 보낼 때나 그 세션의 차례가 끝날 때 다시 보냅니다.`
    : codex ? (s.inbox ? SEND_HINT_CODEX[s.status] || "Codex 가 받을 준비가 됐습니다. 승인 창은 대신하지 못하니 Codex 화면에서 답하세요."
      : "이 대화는 그 Codex 화면에 더는 없습니다(/clear 로 새 대화가 시작됨). 보낸 글은 대기로 남습니다.")
    : s.inbox ? SEND_HINT[s.status] || "Claude 가 받을 준비가 됐습니다. 승인 창은 대신하지 못하니 터미널에서 답하세요."
    : "받을 훅이 아직 없습니다. 플러그인으로 설치한 세션에서 차례가 한 번 끝나면 준비됩니다. 그전에 보낸 글은 대기로 남습니다.");
  // 보낸 글은 보는 세션 것만 안다(다른 세션의 장면은 받지 않는다). 대상이 있으면 그 대상에 보낸 것만
  const msgs = mine ? Object.values(scene.msgs || {}).filter((m) => !ask.target || m.target?.id === ask.target).sort((a, b) => b.t - a.t).slice(0, 5) : [];
  const listKey = JSON.stringify(msgs.map((m) => [m.mid, m.state]));
  if (force || $("c-list").dataset.key !== listKey) {
    $("c-list").dataset.key = listKey;
    $("c-list").replaceChildren(...msgs.map((m) => {
      const li = el("li");
      li.append(el("span", `k ${m.state}`, MSG_STATE_KO[m.state] || m.state), document.createTextNode(`${MSG_KIND_KO[m.kind]}${m.target ? " · " + m.target.id : ""}: ${m.text}`));
      li.title = `${fmtClock(m.t)}${m.why ? " · " + m.why : ""}`;
      return li;
    }));
  }
  markTarget();
  placeComposer();
}
// 창을 붙일 요소의 아래에(넘치면 위에) 놓고 화면 안으로 자른다. 요소가 잠깐 없으면(다시 그리는 중) 그 자리에 둔다
function placeComposer() {
  if (composer.hidden || !ask) return;
  const a = ask.anchor(), w = composer.offsetWidth, h = composer.offsetHeight;
  const r = a?.isConnected ? a.getBoundingClientRect() : null;
  if (!r || (!r.width && !r.height)) {
    // 붙일 곳이 사라졌거나 접혀 있다: 그 자리에 두되 창 크기가 줄었으면 화면 안으로 당긴다
    composer.style.left = `${clamp(composer.offsetLeft, 8, Math.max(8, innerWidth - w - 8))}px`;
    composer.style.top = `${clamp(composer.offsetTop, 8, Math.max(8, innerHeight - h - 8))}px`;
    return;
  }
  if (canvas.busy() && $("canvas").contains(a)) return; // 배치를 재는 중에는 상자가 0,0 에 있다
  let top = r.bottom + 6;
  if (top + h > innerHeight - 8 && r.top - 6 - h >= 8) top = r.top - 6 - h;
  composer.style.left = `${clamp(r.left, 8, Math.max(8, innerWidth - w - 8))}px`;
  composer.style.top = `${clamp(top, 8, Math.max(8, innerHeight - h - 8))}px`;
}
// 고른 대상을 그림·계획에 점선으로 표시한다
function markTarget() {
  for (const e of document.querySelectorAll(".target")) e.classList.remove("target");
  if (composer.hidden || !ask?.target || ask.sid !== state.sid) return;
  canvas.elementOf(ask.target)?.classList.add("target");
  document.querySelector(`#plan-body li[data-id="${CSS.escape(ask.target)}"]`)?.classList.add("target");
}
composer.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const raw = $("c-text").value, text = raw.trim();
  if (!text || !ask || sending || $("c-send").disabled) return;
  const kind = kindNow(), to = ask, cid = ask.cid;
  // 보내는 글을 초안으로 맞춰 둔 뒤(0.3초 저장을 기다리지 않음), 보내는 사이에는 다시 쓰지 않는다(창을 닫아도).
  // 보낸 뒤 고치면 input 이 다시 켠다
  saveDraft();
  to.typed = false;
  sending = true;
  $("c-send").disabled = $("c-collect").disabled = true;
  let out;
  try { out = await boardOp({ op: "send", sid: to.sid, kind, text, target: to.target || null, cid }); }
  finally { sending = false; }
  renderComposer(viewScene());
  renderBasket();
  if (!out.ok) {
    // 앞서 보낸 같은 번호의 글과 내용이 다르다(보낸 뒤 탭이 닫혀 남은 초안을 고쳤다): 새 번호로 바꿔 다시 누르면 새 글로 간다
    if (out.conflict) renumber(to, cid);
    return;
  }
  toast("보냈습니다");
  // 이 글의 초안만 지운다: 번호가 같고 내용도 보낸 것과 같을 때(그사이 다른 탭에서 고친 초안은 남긴다)
  changeCompose((c) => {
    const d = c.drafts[to.key];
    if (d?.cid === cid && d.kind === kind && d.text === raw) delete c.drafts[to.key];
  });
  if (ask === to) { ask.typed = false; $("c-text").value = ""; closeComposer(); }
});

// ---- 모아 보내기 ----
// 보내기 창의 「모아 두기」 로 글을 모았다가 화면 아래 띠에서 한 번에 보낸다. 받는 세션은 하나뿐이다(그 세션의 상자·단계·
// 세션 전체를 섞어 모은다). 서버는 새 글을 모두 넣거나 하나도 넣지 않고, 이미 받은 cid 는 건너뛴다. 모은 글은 저장해 둔다
let clearArmed = 0; // 「비우기」 를 한 번 누른 뒤 다시 누르기를 기다리는 타이머
// 같은 번호로 다른 글을 보내려 했다: 거절된 쪽에만 새 번호를 준다. to 가 있으면 그 창의 초안(하나 보내기), 없으면
// 모은 글 가운데 그 번호의 글(묶음 보내기). 다른 쪽(같은 번호로 이미 보낸 글)은 건드리지 않는다
function renumber(to, cid) {
  const fresh = newCid();
  if (to && ask === to) ask.cid = fresh;
  changeCompose((c) => {
    if (to) { if (c.drafts[to.key]?.cid === cid) c.drafts[to.key].cid = fresh; }
    else for (const x of c.basket.items) if (x.cid === cid) x.cid = fresh;
  });
  toast("앞서 보낸 같은 글과 내용이 달라 새 글로 바꿨습니다. 다시 누르면 보냅니다");
}
$("c-collect").addEventListener("click", async () => {
  const text = $("c-text").value.trim();
  // 보내는 중인 글은 모으지 않는다(보낸 뒤에도 모은 목록에 남아 한 번 더 간다)
  if (!text || !ask || sending || $("c-collect").disabled) return;
  if (new TextEncoder().encode(text).length > MSG_LIMITS.bytes) return toast(`글은 ${MSG_LIMITS.bytes}바이트 이하`);
  const to = ask, draftCid = ask.cid, kind = kindNow(), alt = newCid(), target = to.target || null;
  const it = to.target && to.sid === state.sid && own(state.scene.items, to.target);
  const name = it ? itemName(it) : to.target || "세션 전체";
  const why = await changeCompose((c) => {
    const b = c.basket;
    if (b.items.length && b.sid !== to.sid) return "다른 세션에 보낼 글이 모여 있습니다. 먼저 보내거나 비우세요";
    // 다른 탭에서 같은 초안을 이미 모았으면(번호가 같다) 내용도 같을 때만 한 번으로 친다. 고친 글이면 새 번호로 따로 둔다
    const same = b.items.find((x) => x.cid === draftCid);
    const cid = same && (same.text !== text || same.kind !== kind || same.target !== target) ? alt : draftCid;
    if (!b.items.some((x) => x.cid === cid)) {
      if (b.items.length >= MSG_LIMITS.queued) return `한 번에 ${MSG_LIMITS.queued}개까지 모읍니다`;
      b.sid = to.sid;
      b.items.push({ cid, kind, text, target, name, t: Date.now() });
    }
    if (c.drafts[to.key]?.cid === draftCid) delete c.drafts[to.key];
    return "";
  });
  if (why) return toast(why);
  if (ask === to) { ask.typed = false; $("c-text").value = ""; closeComposer(); }
  toast(`모아 두었습니다(${compose.basket.items.length}개)`);
});
function renderBasket() {
  const b = compose.basket, n = b.items.length;
  $("basket").hidden = !n || ONLY_TL;
  if (!n) return;
  // 받을 대화가 끝났거나 목록에 없으면(지웠음) 보내지 못한다. 모은 글은 사용자가 빼거나 비울 때까지 둔다
  const s = state.sessions.get(b.sid), ended = !s || s.status === "ended";
  const where = s ? sessName(s) + (s.status === "ended" ? "(끝남: 보낼 수 없음)" : "") : `${b.sid.slice(0, 8)}(목록에 없음: 보낼 수 없음)`;
  $("b-sum").textContent = `모은 글 ${n}개 · 받는 곳: ${where}${compose.saved ? "" : " · 저장되지 않음: 이 탭을 닫으면 사라집니다"}`;
  $("b-send").disabled = sending || ended || !canWrite();
  $("b-send").title = ended ? "끝났거나 지운 대화에는 보낼 수 없습니다. 빼거나 비우세요" : "모은 글을 한 번에 보냅니다. 하나라도 보낼 수 없으면 하나도 보내지 않습니다";
  const key = JSON.stringify(b.items.map((x) => [x.cid, x.kind, x.name, x.text]));
  if ($("b-list").dataset.key === key) return;
  $("b-list").dataset.key = key;
  // 다시 만들면 초점을 잃으므로 빼기 단추에 있던 초점은 같은 자리(없으면 마지막 줄)로 돌린다
  const at = document.activeElement?.closest?.("#b-list li") ? [...$("b-list").children].indexOf(document.activeElement.closest("li")) : -1;
  $("b-list").replaceChildren(...b.items.map((x, i) => {
    const li = el("li"), out = el("button", "mini", "빼기");
    out.type = "button";
    out.dataset.cid = x.cid;
    out.setAttribute("aria-label", `${i + 1}번째 글 빼기`);
    li.append(el("span", "", `${MSG_KIND_KO[x.kind]} · ${x.name}: ${x.text}`), out);
    return li;
  }));
  if (at >= 0) ($("b-list").children[Math.min(at, n - 1)]?.querySelector("button") || $("b-view")).focus();
}
$("b-view").addEventListener("click", () => {
  const open = $("b-list").hidden;
  $("b-list").hidden = !open;
  $("b-view").setAttribute("aria-expanded", String(open));
  $("b-view").textContent = open ? "접기" : "보기";
});
$("b-list").addEventListener("click", async (ev) => {
  const cid = ev.target.closest("button[data-cid]")?.dataset.cid;
  if (!cid) return;
  await changeCompose((c) => {
    c.basket.items = c.basket.items.filter((x) => x.cid !== cid);
    if (!c.basket.items.length) c.basket.sid = null;
  });
  if (!compose.basket.items.length) $("compose").focus();
});
$("b-clear").addEventListener("click", async () => {
  // 쓴 글을 버리므로 한 번 더 눌러야 비운다
  if (!clearArmed) {
    $("b-clear").textContent = "한 번 더 누르면 비웁니다";
    clearArmed = setTimeout(() => { clearArmed = 0; $("b-clear").textContent = "비우기"; }, 3000);
    return;
  }
  clearTimeout(clearArmed);
  clearArmed = 0;
  $("b-clear").textContent = "비우기";
  await changeCompose((c) => { c.basket = { sid: null, items: [] }; });
  $("compose").focus();
});
$("b-send").addEventListener("click", () => {
  if (!compose.basket.items.length || sending || $("b-send").disabled) return;
  // 한 번에 한 탭만 보낸다. 잠근 뒤 최신 목록을 읽어 보내고, 성공하면 응답이 확인한 번호만 지운다(그사이 더 모은 글은 남는다)
  const run = async () => {
    refreshCompose();
    const { sid, items } = compose.basket;
    if (!items.length) return;
    sending = true;
    renderBasket();
    let out;
    try { out = await boardOp({ op: "send", sid, items: items.map(({ cid, kind, text, target }) => ({ cid, kind, text, target })) }); }
    finally { sending = false; }
    if (out.ok) {
      const done = new Set(out.cids);
      await changeCompose((c) => {
        c.basket.items = c.basket.items.filter((x) => !done.has(x.cid));
        if (!c.basket.items.length) c.basket.sid = null;
      });
      toast(`${items.length}개를 보냈습니다`);
    } else if (out.conflict) renumber(null, out.conflict);
    // 보내는 동안 단추가 꺼져 초점이 body 로 빠졌을 수 있다. 띠가 사라지면 맨 위 단추로, 남았으면(실패·그사이 더 모음)
    // 「한꺼번에 보내기」 로 돌린다. 그사이 다른 곳에서 쓰고 있으면 건드리지 않는다
    const act = document.activeElement, inBar = !act || act === document.body || $("basket").contains(act);
    renderBasket();
    renderComposer(viewScene());
    if (inBar) (compose.basket.items.length ? $("b-send") : $("compose")).focus();
  };
  if (navigator.locks?.request) navigator.locks.request("atv-send", run); else run();
});
// 보낸 글 수 표시를 누르면 그 단계의 보내기 창(그림의 상자는 canvas.js 가 onMail 로 알린다)
$("plan-body").addEventListener("click", (ev) => {
  const li = ev.target.closest(".mail")?.closest("li[data-id]");
  if (li) { askAbout(li); return; }
  // 줄 펴기·접기: ▸ 단추, 또는 아래가 있는 줄의 머리(다른 단추·링크를 누른 것은 빼고)
  const tog = ev.target.closest("button.tog") || (!ev.target.closest("button, a") && getSelection()?.isCollapsed !== false && ev.target.closest(".head")?.querySelector(":scope > button.tog"));
  if (tog) togglePlan(tog.dataset.tog, tog.getAttribute("aria-expanded") !== "true");
});

// 말풍선: 그림의 상자나 계획의 단계에 마우스가 들어오거나 초점이 오면 그 오른쪽 위 모서리에 띄운다.
// 나가면 잠깐 뒤에 숨긴다(말풍선으로 옮겨 가는 사이에 사라지지 않게)
const askBtn = $("ask");
let askFor = null, askHide = 0;
const askHost = (t) => (t instanceof Element ? t.closest("#canvas .part[data-id], #plan-body li[data-id]") : null);
function showAsk(hit) {
  if (!sendable()) return;
  clearTimeout(askHide);
  askFor = hit;
  const who = agentName(state.sessions.get(state.sid));
  setIcon(askBtn.querySelector("svg"), agentLogo(state.sessions.get(state.sid)));
  askBtn.setAttribute("aria-label", hit.matches("li") ? `이 단계에 대해 ${who} 에 보내기` : `이 상자에 대해 ${who} 에 보내기`);
  askBtn.hidden = false;
  // 상자는 오른쪽 위 가장자리에 걸쳐 올려 이름을 가리지 않는다(위가 화판 밖이면 안쪽). 상자와 맞닿게 두어야
  // 말풍선으로 옮겨 가는 사이에 바깥 묶음을 지나지 않는다(지나면 묶음의 말풍선으로 바뀐다). 계획 단계는 줄 안 오른쪽에 둔다
  const r = hit.getBoundingClientRect(), w = askBtn.offsetWidth, h = askBtn.offsetHeight;
  const top = hit.closest("#canvas-scroll, #plan-body").getBoundingClientRect().top;
  const y = !hit.matches("li") && r.top - h + 4 >= top ? r.top - h + 4 : r.top + 2;
  askBtn.style.left = `${clamp(r.right - w - 2, 4, innerWidth - w - 4)}px`;
  askBtn.style.top = `${clamp(y, 4, innerHeight - h - 4)}px`;
}
function hideAsk(now = false) {
  clearTimeout(askHide);
  const go = () => { askBtn.hidden = true; askFor = null; };
  if (now) go(); else askHide = setTimeout(go, 400);
}
function askAbout(hit) {
  if (!sendable()) return;
  const id = hit.dataset.id, inPlan = hit.matches("li");
  const find = () => (inPlan ? $("plan-body").querySelector(`li[data-id="${CSS.escape(id)}"]`) : canvas.elementOf(id));
  hideAsk(true);
  openComposer({ sid: state.sid, target: id, anchor: find, back: find });
}
for (const host of [$("canvas"), $("plan-body")]) {
  host.addEventListener("pointerover", (ev) => { const hit = askHost(ev.target); if (hit) showAsk(hit); });
  host.addEventListener("pointerout", (ev) => {
    const hit = askHost(ev.target);
    if (hit && !hit.contains(ev.relatedTarget) && ev.relatedTarget !== askBtn) hideAsk();
  });
  host.addEventListener("focusin", (ev) => { const hit = askHost(ev.target); if (hit) showAsk(hit); });
  host.addEventListener("focusout", (ev) => { if (ev.relatedTarget !== askBtn) hideAsk(); });
  // 상자·단계에 초점이 있을 때 Enter 로 연다(그 안의 다른 요소에서 누른 Enter 는 건드리지 않는다)
  host.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" || askHost(ev.target) !== ev.target) return;
    ev.preventDefault();
    askAbout(ev.target);
  });
}
askBtn.addEventListener("pointerenter", () => clearTimeout(askHide));
askBtn.addEventListener("pointerleave", () => hideAsk());
askBtn.addEventListener("click", () => { if (askFor) askAbout(askFor); });
// 스크롤하면 말풍선은 숨기고 보내기 창은 붙은 자리를 따라간다
document.addEventListener("scroll", (ev) => {
  if (!askBtn.hidden && askFor && (ev.target === document || (ev.target instanceof Node && ev.target.contains(askFor)))) {
    if (askFor === document.activeElement) showAsk(askFor); else hideAsk(true); // 초점으로 끌려온 스크롤이면 따라간다
  }
  placeComposer();
}, true);
addEventListener("resize", placeComposer);

if (ONLY_TL) {
  document.body.classList.add("only-tl");
  layout.foldTl = false;
}
// 문서만 띄운 새 창(#s=세션&u=문서 주소): 목록을 받은 뒤 연다
if (ONLY_DOC) {
  document.body.classList.add("only-doc");
  const h = new URLSearchParams(location.hash.slice(1));
  const fromHash = (h) => ({ u: h.get("u") || "", line: Number(h.get("line")) || 0, seqs: (h.get("seqs") || "").split(",").map(Number).filter((n) => n > 0) });
  const show = ({ u: url, line, seqs }) => { if (url.startsWith("/doc/")) openDoc(linkedDoc(url), { line, seqs }); };
  const first = fromHash(h);
  const wait = () => (docs.sid && docs.sid === state.sid ? show(first) : setTimeout(wait, 100));
  setTimeout(wait, 100);
  // 큰 창이 같은 이름의 이 창에 다른 문서를 열면 주소의 해시만 바뀐다
  addEventListener("hashchange", () => { const x = fromHash(new URLSearchParams(location.hash.slice(1))); if (x.u) show(x); });
}
// 쓰기 열쇠가 없으면 쓰기 단추를 끄고 위에 알린다(눌러도 1초 남짓 뜨는 알림만으로는 이유를 알기 어렵다)
if (!store.get("atv.w")) {
  $("nokey").hidden = false;
  for (const id of ["compose", "group-add", "sess-name", "settings-open"]) { $(id).disabled = true; $(id).title = $("nokey").title; }
}
applyLayout();
setZoom(view.zoom);
setFollow(view.follow);
// ---- 찾기: 이 화판(그림·계획) · 이 세션 타임라인 · 세션·프로젝트 · 다른 세션 기록(서버) ----
// 맨 위 「찾기」 나 / · Ctrl+K 로 연다. 입력하는 대로 결과가 바뀌고 ↑ ↓ 로 고르고 Enter(또는 누르기)로 연다.
// Esc 나 창 바깥을 누르면 닫는다. 낱말을 여럿 쓰면 모두 담은 것만 찾는다(대소문자 무시)
const finder = { open: false, q: "", active: -1, opts: [], ctl: null, timer: 0, remote: null, back: null };
const searchBox = $("search"), searchQ = $("search-q"), searchList = $("search-list");
const FIND_MAX = { board: 8, tl: 30, sess: 8 };
function openSearch() {
  if (!finder.open) {
    finder.open = true;
    finder.back = document.activeElement;
    finder.q = null; // 닫혔다 다시 열면 같은 말이어도 새로 찾고 첫 줄을 고른다(옛 서버 결과·오류를 쓰지 않는다)
    finder.remote = null;
    searchBox.hidden = false;
    searchQ.setAttribute("aria-expanded", "true");
    $("search-open").setAttribute("aria-expanded", "true");
    runSearch();
  }
  searchQ.focus();
  searchQ.select();
}
function closeSearch(restore = true) {
  if (!finder.open) return;
  finder.open = false;
  searchBox.hidden = true;
  searchQ.setAttribute("aria-expanded", "false");
  $("search-open").setAttribute("aria-expanded", "false");
  finder.ctl?.abort();
  clearTimeout(finder.timer);
  if (finder.remote?.loading) finder.remote = null; // 받는 중이던 서버 찾기를 버린다(같은 말로 다시 열면 다시 묻는다)
  if (restore && finder.back?.isConnected) finder.back.focus({ preventScroll: true });
}
// 맞은 낱말을 칠한 글(innerHTML 을 쓰지 않는다)
function marked(text, terms) {
  const out = document.createDocumentFragment(), low = text.toLowerCase();
  for (let i = 0; i < text.length;) {
    let at = -1, len = 0;
    for (const w of terms) { const k = low.indexOf(w, i); if (k >= 0 && (at < 0 || k < at || (k === at && w.length > len))) { at = k; len = w.length; } }
    if (at < 0) { out.append(text.slice(i)); break; }
    if (at > i) out.append(text.slice(i, at));
    out.append(el("mark", "", text.slice(at, at + len)));
    i = at + len;
  }
  return out;
}
// 타임라인 줄의 종류 이름(타임라인 표지와 같은 말)
function tlLabel(e) {
  if (e.type === "msg") return "보낸 글";
  if (e.type === "note") return NOTE_KO[e.kind] || "메모";
  if (e.type === "run") return "명령";
  if (e.f === "prompt" && !e.sys) return "사용자";
  return factParts(e)[0];
}
const partLabel = (it) => (it.kind === "step" ? "작업" : it.kind === "edge" ? "선" : "그림");
// 그림에서 보일 자리: 목록 항목은 그 목록, 선은 시작 부품
function partAnchor(scene, it) {
  let p = it;
  for (let i = 0; p && p.kind === "item" && i < 10; i++) p = own(scene.items, p.in);
  if (p && p.kind === "edge") p = own(scene.items, p.from);
  return p ? p.id : null;
}
function localGroups(terms) {
  const scene = viewScene(), now = Date.now(), groups = [];
  const board = [];
  for (const it of Object.values(scene.items).sort((a, b) => a.ord - b.ord)) {
    const text = itemText(it);
    if (!matchAll(text, terms)) continue;
    const go = it.kind === "step" ? { step: it.id } : { part: partAnchor(scene, it) };
    board.push({ kind: partLabel(it), text: snippet(text, terms), meta: it.status ? ST_KO[it.status] : "", go: { sid: state.sid, ...go } });
  }
  if (board.length) groups.push({ title: "이 화판", count: board.length, rows: board.slice(0, FIND_MAX.board), note: board.length > FIND_MAX.board ? `외 ${board.length - FIND_MAX.board}개 — 낱말을 더 써서 좁혀 보세요` : "" });
  const tl = [];
  let n = 0;
  for (let i = scene.timeline.length - 1; i >= 0; i--) {
    const e = scene.timeline[i], text = entryText(scene, e);
    if (matchAll(text, terms) && ++n <= FIND_MAX.tl) tl.push({ kind: tlLabel(e), text: snippet(text, terms), meta: fmtWhen(e.t, now), go: { sid: state.sid, seq: e.seq, key: tlKey(e) } });
  }
  if (n) groups.push({ title: "이 세션 타임라인", count: n, rows: tl, note: n > FIND_MAX.tl ? `외 ${n - FIND_MAX.tl}개(옛 기록) — 낱말을 더 써서 좁혀 보세요` : "" });
  const sess = [];
  for (const [pid, p] of Object.entries(state.projects.projects)) {
    if (matchAll(`${p.name} ${p.purpose || ""}`, terms)) sess.push({ kind: "프로젝트", text: p.name, meta: p.done ? "끝난 프로젝트" : p.purpose || "", go: { proj: pid } });
  }
  for (const s of [...state.sessions.values()].sort((a, b) => b.lastT - a.lastT)) {
    if (s.empty || !matchAll(`${sessName(s)} ${s.title} ${s.ai || ""} ${s.cwd}`, terms)) continue;
    sess.push({ kind: "세션", text: sessName(s), meta: `${base(s.cwd) || "폴더 모름"} · ${fmtAgo(s.lastT, now)}`, go: { sid: s.id } });
  }
  if (sess.length) groups.push({ title: "세션 · 프로젝트", count: sess.length, rows: sess.slice(0, FIND_MAX.sess), note: sess.length > FIND_MAX.sess ? `외 ${sess.length - FIND_MAX.sess}개` : "" });
  return groups;
}
// 다른 세션 기록(서버). 보는 세션은 위 「이 세션 타임라인」 이 다 보이므로 뺀다
function remoteGroup(terms) {
  const r = finder.remote, rows = [];
  if (r.loading) return { title: "다른 세션 기록", rows, note: "다른 세션에서 찾는 중…" };
  if (r.error) return { title: "다른 세션 기록", rows, note: "다른 세션은 화판 서버에서 찾지 못했습니다" };
  const now = Date.now();
  let total = 0;
  for (const s of r.sessions) {
    if (s.id === state.sid) continue;
    total += s.n;
    const name = state.sessions.has(s.id) ? sessName(state.sessions.get(s.id)) : s.id.slice(0, 8);
    for (const h of s.hits) {
      const kind = h.type === "part" || h.type === "step" ? (h.type === "step" ? "작업" : "그림") : tlLabel(h);
      rows.push({ kind, text: h.text, meta: h.t ? `${name} · ${fmtWhen(h.t, now)}` : name, go: { sid: s.id, ...(h.seq != null ? { seq: h.seq, key: h.key } : h.type === "step" ? { step: h.id } : { part: h.id }) } });
    }
    if (s.n > s.hits.length) rows.push({ kind: "", text: `${name} 에서 외 ${s.n - s.hits.length}건`, meta: "열어서 다시 찾기", go: { sid: s.id, again: true } });
  }
  return { title: "다른 세션 기록", count: total || undefined, rows, note: r.more ? `세션 ${r.more}개 더 — 낱말을 더 써서 좁혀 보세요` : r.partial ? "앞의 세션만 찾음 — 낱말을 더 써서 좁혀 보세요" : rows.length ? "" : "다른 세션에는 없습니다" };
}
function runSearch() {
  const q = searchQ.value.trim();
  const changed = q !== finder.q;
  finder.q = q;
  clearTimeout(finder.timer);
  if (searchTerms(q).length && q.length >= 2) {
    if (changed || !finder.remote) { finder.remote = { loading: true }; finder.timer = setTimeout(() => remoteSearch(q), 250); }
  } else { finder.ctl?.abort(); finder.remote = null; }
  renderSearch(changed);
}
function remoteSearch(q) {
  finder.ctl?.abort();
  const ctl = (finder.ctl = new AbortController());
  fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctl.signal })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((d) => { if (finder.q === q) { finder.remote = { sessions: d.sessions || [], more: d.more || 0, partial: !!d.partial }; renderSearch(false); } })
    .catch((e) => { if (e.name !== "AbortError" && finder.q === q) { finder.remote = { error: true }; renderSearch(false); } });
}
function renderSearch(reset) {
  const terms = searchTerms(finder.q);
  const groups = terms.length ? [...localGroups(terms), ...(finder.remote ? [remoteGroup(terms)] : [])] : [];
  const keep = !reset && finder.active >= 0 ? finder.active : 0;
  finder.opts = [];
  finder.gen = (finder.gen || 0) + 1; // 다시 그릴 때마다 선택지 id 를 바꿔 화면 읽기 프로그램이 고른 줄을 다시 읽게 한다
  const out = [], notes = [];
  groups.forEach((g, gi) => {
    if (!g.rows.length) { if (g.note) notes.push(g.note); return; }
    const sec = el("div", "s-group");
    sec.setAttribute("role", "group");
    const head = el("div", "s-head", (g.count ? `${g.title} · ${g.count}` : g.title) + (g.note ? ` (${g.note})` : ""));
    head.id = `s-head-${finder.gen}-${gi}`;
    sec.setAttribute("aria-labelledby", head.id);
    sec.append(head);
    for (const r of g.rows) {
      const i = finder.opts.length, opt = el("div", "s-opt"), text = el("span", "s-text");
      opt.id = `s-opt-${finder.gen}-${i}`;
      opt.setAttribute("role", "option");
      text.append(marked(r.text, terms));
      opt.append(el("span", "s-kind", r.kind), text, el("span", "s-meta", r.meta || ""));
      opt.title = r.text;
      opt.addEventListener("pointerdown", (ev) => ev.preventDefault()); // 입력 칸의 초점을 지킨다
      opt.addEventListener("click", () => chooseFound(i));
      opt.addEventListener("pointermove", () => { if (finder.active !== i) setFound(i); });
      finder.opts.push({ el: opt, go: r.go });
      sec.append(opt);
    }
    out.push(sec);
  });
  // 알림 줄(목록 상자 밖, 화면 읽기 프로그램이 읽는다): 안내·결과 수·서버 상태
  const st = !terms.length ? "찾을 말을 쓰세요. 이 화판의 그림·작업, 이 세션의 타임라인(옛 기록까지), 세션·프로젝트의 이름과 폴더, 다른 세션의 기록에서 찾습니다. 낱말을 여럿 쓰면 모두 담은 것만 찾습니다."
    : finder.opts.length ? [`${finder.opts.length}개 찾음`, ...notes].join(" · ") : finder.remote?.loading ? "찾는 중…" : ["찾은 것이 없습니다", ...notes].join(" · ");
  if ($("search-status").textContent !== st) $("search-status").textContent = st;
  searchList.hidden = !out.length;
  searchList.replaceChildren(...out);
  setFound(finder.opts.length ? Math.min(keep, finder.opts.length - 1) : -1);
}
function setFound(i) {
  finder.active = i;
  finder.opts.forEach((o, k) => o.el.setAttribute("aria-selected", String(k === i)));
  const o = finder.opts[i];
  if (o) { searchQ.setAttribute("aria-activedescendant", o.el.id); o.el.scrollIntoView({ block: "nearest" }); }
  else searchQ.removeAttribute("aria-activedescendant");
}
function chooseFound(i) {
  const o = finder.opts[i];
  if (!o) return;
  const q = finder.q;
  closeSearch(false);
  const g = o.go;
  if (g.proj) { showProject(g.proj); return; }
  if (g.sid && g.sid !== state.sid) connect(g.sid); // 이어 아래 자리로 간다(스냅샷을 받은 뒤)
  if (g.again) { searchQ.value = q; openSearch(); return; }
  // 접어 둔 계획·타임라인 칸은 펴고 간다
  const unfold = (g.step && layout.foldPlan && "foldPlan") || (g.seq != null && layout.foldTl && "foldTl");
  if (unfold) { layout[unfold] = false; applyLayout(); saveLayout(); }
  state.focus = { sid: g.sid || state.sid, ...g };
  if (g.seq != null) state.tlFocus = g.seq; // 400줄 밖·거른 줄이라도 그 줄까지 보인다
  if (g.step) state.planReveal = g.step; // 접힌 줄 안이어도 그 단계까지 펼쳐 보인다(세션을 바꾸거나 작업 칸의 줄을 펴고 접을 때까지)
  queueRender();
}
// 찾은 자리로 간다: 타임라인 줄·계획 단계는 그린 바로 뒤에, 그림 부품은 배치가 끝난 뒤에
function applyFocus(afterCanvas) {
  const f = state.focus;
  if (!f || f.sid !== state.sid || !state.snapped) return;
  if (f.part && !afterCanvas) showCanvas(); // 판서를 보고 있으면 그림으로 돌린다(이어서 그림을 그린 뒤 그 부품으로 간다)
  const flashIt = (e) => { e.classList.remove("flash"); void e.offsetWidth; e.classList.add("flash"); };
  if (f.seq != null) {
    const li = $("tl-body").querySelector(f.key ? `li[data-key="${CSS.escape(f.key)}"]` : `li[data-seq="${f.seq}"]`);
    if (li) { state.focus = null; state.tlJumpT = performance.now(); li.scrollIntoView({ block: "center" }); flashIt(li); if (!li.hasAttribute("tabindex")) li.tabIndex = -1; li.focus({ preventScroll: true }); } // 전체 보기 줄은 Tab 자리를 지킨다
    else if (afterCanvas) state.focus = null; // 그 줄이 없다(지워진 세션 따위)
  } else if (f.step) {
    if (planTab() === "docs") setPlanTab("plan");
    const li = $("plan-body").querySelector(`li[data-id="${CSS.escape(f.step)}"]`);
    if (li) { state.focus = null; li.scrollIntoView({ block: "center" }); flashIt(li); li.focus({ preventScroll: true }); }
    else if (afterCanvas) state.focus = null;
  } else if (f.part && afterCanvas && !canvas.busy()) {
    if (canvas.unfold(f.part)) return; // 접힌 묶음 안: 펼쳐 다시 그린 뒤에 고른다
    state.focus = null;
    closeDoc(false);
    if (revealPart(f.part)) canvas.elementOf(f.part)?.focus({ preventScroll: true });
  } else if (!f.part) { state.focus = null; $("sess-name").focus({ preventScroll: true }); } // 세션·프로젝트만 골랐다
}
$("search-open").addEventListener("click", () => (finder.open ? closeSearch() : openSearch()));
searchQ.addEventListener("input", runSearch);
searchQ.addEventListener("keydown", (ev) => {
  if (ev.isComposing || ev.keyCode === 229) return; // 한글 조합 중(조합을 끝내는 Enter 가 한 번 더 온다)
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    ev.preventDefault();
    if (finder.opts.length) setFound((finder.active + (ev.key === "ArrowDown" ? 1 : -1) + finder.opts.length) % finder.opts.length);
  } else if (ev.key === "Enter") { ev.preventDefault(); chooseFound(finder.active); }
  else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); closeSearch(); }
});
document.addEventListener("pointerdown", (ev) => { if (finder.open && !searchBox.contains(ev.target) && !$("search-open").contains(ev.target)) closeSearch(false); }, true);
document.addEventListener("keydown", (ev) => {
  if (ONLY_TL || document.querySelector("dialog[open]")) return; // 떼어 본 타임라인 창에는 찾기가 없고, 도움말·설정 창 뒤에서는 열지 않는다
  if ((ev.key === "k" || ev.key === "K") && (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey) { ev.preventDefault(); openSearch(); return; }
  if (ev.key !== "/" || ev.ctrlKey || ev.metaKey || ev.altKey || help.open) return;
  const t = ev.target;
  if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return; // 글을 쓰는 중
  ev.preventDefault();
  openSearch();
});

window.__atv = state; // 화면 검사 도구가 상태를 읽는다
// 그림 칸은 처음 그릴 때 글 폭을 재고 글꼴이 바뀌어도 다시 재지 않으므로, 본문 글꼴을 받은 뒤 잇는다(늦어도 1.5초 뒤에는 잇는다)
await Promise.race([Promise.all(["400", "600"].map((w) => document.fonts.load(`${w} 14px "Noto Sans KR"`, "가A"))).catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
startHub();
connect(null);
