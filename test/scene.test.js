// 장면 규칙 시험: 명령 검사, 지금 단계, 훅 사실의 순서 처리, 재생이 실시간과 같은지
import { test } from "node:test";
import assert from "node:assert/strict";
import { newScene, applyRes, evalPlan, evalDraw, evalNote, evalFact, idsLine, overview, recent, evalDeliver, evalMove, entryText, itemText, searchTerms, matchAll, snippet, currentStep, resumeRule, checkResume, LEGACY_RESUME, evalSend, expireMsgs, drawingStale, DRAW_SLACK, agentsRunning, llmRunning, llmCounts, evalExplain, explainKey, pagesOfTask, pageTaskTitle, EXPLAIN_LIMITS } from "../lib/scene.js";

// 서버처럼: 검사 → 기록(JSON) → 기록을 되읽어 적용
function harness(resume) {
  const scene = newScene(), log = [];
  let seq = 0;
  const run = (fn, input, t, ht) => {
    const ctx = { t, seq: ++seq, ...(ht !== undefined && { ht }), ...(resume && { resume }) };
    const out = fn(scene, input, ctx);
    const res = JSON.parse(JSON.stringify(out.res));
    applyRes(scene, res);
    log.push(res);
    return out.msg;
  };
  return {
    scene, log,
    plan: (input, t = 1000) => run(evalPlan, input, t),
    draw: (input, t = 1000) => run(evalDraw, input, t),
    note: (input, t = 1000) => run(evalNote, input, t),
    fact: (f, t = 1000, ht = t) => run(evalFact, f, t, ht),
    replay() { const s = newScene(); for (const r of log) applyRes(s, r); return s; },
  };
}

test("개요(overview): 결정 대기 > 막힘, 글은 지금의 대기·막힘을 세운 메모(답 받은 대기·상태가 바뀌기 전 메모는 빼고), 없으면 단계 메모·이름, 끝난 대화는 싣지 않음", () => {
  const h = harness();
  h.plan({ steps: [{ id: "a", title: "고치기", status: "doing" }, { id: "b", title: "검증" }] }, 1000);
  assert.deepEqual(overview(h.scene), { cur: { title: "고치기", status: "doing" }, hold: null });
  h.draw({ ops: [{ id: "x", kind: "box", label: "빌드 서버", status: "blocked" }] }, 1100);
  assert.deepEqual(overview(h.scene).hold, { kind: "blocked", text: "빌드 서버" }, "메모가 없으면 부품 이름");
  h.note({ text: "빌드 서버 응답 기다림", kind: "blocked", on: "x" }, 1200);
  assert.deepEqual(overview(h.scene).hold, { kind: "blocked", text: "빌드 서버 응답 기다림" });
  h.note({ text: "첫 질문 승인?", kind: "wait" }, 1300); // on 없음: 지금 단계 a
  assert.deepEqual(overview(h.scene), { cur: { title: "고치기", status: "wait" }, hold: { kind: "wait", text: "첫 질문 승인?" } }, "결정 대기가 막힘보다 앞선다");
  h.fact({ f: "prompt", text: "1번" }, 1400);
  assert.deepEqual(overview(h.scene).hold, { kind: "blocked", text: "빌드 서버 응답 기다림" }, "답을 받으면 막힘이 남는다");
  h.plan({ steps: [{ id: "a", status: "wait", note: "두 번째 질문: 배포?" }] }, 1500);
  assert.deepEqual(overview(h.scene).hold, { kind: "wait", text: "두 번째 질문: 배포?" }, "답 받은 옛 메모가 아니라 단계 메모");
  h.draw({ ops: [{ id: "x", status: "doing" }] }, 1600);
  h.draw({ ops: [{ id: "x", status: "blocked", note: "다른 이유" }] }, 1700);
  h.fact({ f: "prompt", text: "2번" }, 1800);
  assert.deepEqual(overview(h.scene).hold, { kind: "blocked", text: "다른 이유" }, "다시 막히기 전의 막힘 메모는 빼고 부품 메모");
  h.fact({ f: "end", reason: "other" }, 1900);
  assert.deepEqual(overview(h.scene), { cur: null, hold: null }, "끝난 대화는 싣지 않는다");
});

test("이번 차례(recent): 마지막 입력이나 화판에서 받은 글 뒤의 파일(같은 파일은 한 번)·명령·실패(가장 늦게 실패한 것)와 차례를 연 글·마지막 답", () => {
  const h = harness();
  h.fact({ f: "start", cwd: "/w", source: "startup" }, 500);
  h.fact({ f: "prompt", text: "요청 A" }, 1000);
  h.fact({ f: "run-start", id: "r1", cmd: "npm test" }, 1100);
  h.fact({ f: "run-end", id: "r1", cmd: "npm test" }, 1200);
  h.fact({ f: "stop", last: "답 A\n둘째 줄" }, 1300);
  assert.deepEqual(recent(h.scene), { files: 0, cmds: 1, fails: 0, failName: "", ask: "요청 A", ans: "답 A" });
  h.fact({ f: "prompt", text: "요청 B" }, 2000);
  h.fact({ f: "edit", tool: "Edit", path: "src/a.js" }, 2100);
  h.fact({ f: "edit", tool: "Edit", path: "/w/src/a.js" }, 2200);
  h.fact({ f: "run-start", id: "long", cmd: "long job", desc: "긴 작업" }, 2300);
  h.fact({ f: "run-start", id: "r2", cmd: "npm run lint" }, 2400);
  h.fact({ f: "run-fail", id: "r2", cmd: "npm run lint", error: "x" }, 2500);
  h.fact({ f: "run-fail", id: "long", cmd: "long job", desc: "긴 작업", error: "y" }, 2600);
  assert.deepEqual(recent(h.scene), { files: 1, cmds: 2, fails: 2, failName: "긴 작업", ask: "요청 B", ans: "" });
  // 화판에서 보낸 글을 Claude 가 받으면 새 차례다
  h.fact({ f: "stop", last: "답 B" }, 2700);
  applyRes(h.scene, evalSend(h.scene, { kind: "instruction", text: "화판 지시 C" }, { t: 2800, seq: 900 }, "m1").res);
  applyRes(h.scene, evalDeliver(h.scene, { t: 2900, seq: 901 }).res);
  h.fact({ f: "run-start", id: "r3", cmd: "git status" }, 3000);
  assert.deepEqual(recent(h.scene), { files: 0, cmds: 1, fails: 0, failName: "", ask: "화판 지시 C", ans: "" });
  assert.equal(recent({ ...h.scene, timeline: [...h.scene.timeline, { type: "fact", f: "stop", last: "긴 답 ".repeat(100), t: 3100 }] }).ans.length, 300, "긴 답은 300자에서 자른다");
});

test("이번 차례(recent): 차례를 연 입력·화판 글과 같은 ms 에 찍힌 앞 차례의 답은 싣지 않는다", () => {
  const h = harness();
  h.fact({ f: "prompt", text: "요청 A" }, 1000);
  h.fact({ f: "stop", last: "답 A" }, 2000);
  h.fact({ f: "prompt", text: "요청 B" }, 2000);
  assert.deepEqual([recent(h.scene).ask, recent(h.scene).ans], ["요청 B", ""], "입력과 같은 ms 의 앞 답");
  h.fact({ f: "stop", last: "답 B" }, 3000);
  applyRes(h.scene, evalSend(h.scene, { kind: "instruction", text: "화판 지시 C" }, { t: 2900, seq: 900 }, "m1").res);
  applyRes(h.scene, evalDeliver(h.scene, { t: 3000, seq: 901 }).res); // Stop 훅이 답을 올리고 같은 ms 에 글을 받아 감
  assert.deepEqual([recent(h.scene).ask, recent(h.scene).ans], ["화판 지시 C", ""], "화판 글을 넘긴 ms 의 앞 답");
});

test("이번 차례(recent): 차례 도중에 받은 화판 글은 차례를 열지 않고, 쉬는 동안 한 번에 받은 글 여럿은 모두 싣는다", () => {
  const h = harness();
  h.fact({ f: "prompt", text: "요청 A" }, 1000);
  h.fact({ f: "edit", tool: "Edit", path: "/w/a.js" }, 1100);
  applyRes(h.scene, evalSend(h.scene, { kind: "comment", text: "화판 의견 B" }, { t: 1150, seq: 900 }, "m1").res);
  applyRes(h.scene, evalDeliver(h.scene, { t: 1200, seq: 901 }).res); // 앞 차례의 Stop 훅이 아직 기다리다가 작업 중에 받아 감
  h.fact({ f: "edit", tool: "Edit", path: "/w/b.js" }, 1300);
  assert.deepEqual([recent(h.scene).files, recent(h.scene).ask], [2, "요청 A"], "차례 도중에 받은 글");
  h.fact({ f: "stop", last: "답 A" }, 1400);
  applyRes(h.scene, evalSend(h.scene, { kind: "instruction", text: "지시 C\n둘째 줄" }, { t: 1500, seq: 902 }, "m2").res);
  applyRes(h.scene, evalSend(h.scene, { kind: "instruction", text: "지시 D" }, { t: 1510, seq: 903 }, "m3").res);
  applyRes(h.scene, evalDeliver(h.scene, { t: 1600, seq: 904 }).res);
  assert.deepEqual(recent(h.scene), { files: 0, cmds: 0, fails: 0, failName: "", ask: "지시 C · 지시 D", ans: "" }, "쉬는 동안 한 번에 받은 두 글");
});

test("plan: 작업을 하위 단계보다 뒤에 진행으로 두어도 지금 단계는 그 아래의 진행 중인 하위 단계", () => {
  const h = harness();
  h.plan({ steps: [{ id: "a", title: "작업 A" }, { id: "a1", title: "조사", parent: "a" }, { id: "a2", title: "고치기", parent: "a" }] });
  assert.match(h.plan({ steps: [{ id: "a1", status: "doing" }, { id: "a", status: "doing" }] }), /지금 a1/);
  assert.deepEqual(overview(h.scene).cur, { title: "조사", status: "doing" });
  h.plan({ steps: [{ id: "a1", status: "done" }, { id: "a2", status: "doing" }] });
  assert.equal(currentStep(h.scene), "a2");
  h.plan({ steps: [{ id: "a2", status: "done" }] });
  assert.equal(currentStep(h.scene), "a", "하위 단계가 다 끝나면 진행 중인 작업");
  h.plan({ steps: [{ id: "b", title: "작업 B", status: "doing" }] });
  assert.equal(currentStep(h.scene), "b", "하위 단계가 없는 새 작업");
  assert.deepEqual(h.replay().items, h.scene.items);
});

test("plan: 앞서 닫지 않고 남은 하위 단계는 그 작업을 다시 열어도 지금 단계가 되지 않고, 한 호출에서 아래부터 연 세 단은 맨 아래가 지금 단계", () => {
  const h = harness();
  h.plan({ steps: [{ id: "a", title: "작업 A", status: "doing" }, { id: "a1", title: "조사", parent: "a", status: "doing" }] }, 1000);
  h.plan({ steps: [{ id: "a", status: "done" }, { id: "b", title: "작업 B", status: "doing" }] }, 2000); // a1 은 진행으로 남음
  h.plan({ steps: [{ id: "b", status: "done" }] }, 3000);
  h.plan({ steps: [{ id: "a", status: "doing" }] }, 4000);
  assert.equal(currentStep(h.scene), "a", "남은 a1 이 아니라 다시 연 작업");
  assert.match(h.note({ text: "확인 필요", kind: "wait" }, 4100), /· a 승인 대기/);
  h.plan({ steps: [{ id: "c", title: "작업 C" }, { id: "c1", title: "일", parent: "c" }, { id: "c1x", title: "세부", parent: "c1" }] }, 5000);
  h.plan({ steps: [{ id: "c1x", status: "doing" }, { id: "c1", status: "doing" }, { id: "c", status: "doing" }] }, 6000);
  assert.equal(currentStep(h.scene), "c1x");
  assert.deepEqual(h.replay().items, h.scene.items);
});

test("plan: 새 단계는 title 필요, 지금 단계는 가장 최근에 doing 이 된 단계", () => {
  const h = harness();
  assert.match(h.plan({ steps: [{ id: "s1" }] }), /새 단계는 title 필요/);
  assert.equal(h.plan({ steps: [{ id: "s1", title: "원인", status: "doing" }, { id: "s2", title: "고치기" }] }), "계획 2단계 · 지금 s1");
  assert.equal(h.plan({ steps: [{ id: "s1", status: "done" }, { id: "s2", status: "doing" }] }), "계획 2단계 · 지금 s2");
  const msg = h.plan({ steps: [{ id: "s1", status: "doing" }] });
  assert.match(msg, /지금 s1 · doing 2: s1 s2/);
  assert.equal(h.scene.items.s1.startT, 1000);
});

test("plan: parent 순환과 깊이를 거부한다", () => {
  const h = harness();
  h.plan({ steps: [{ id: "a", title: "A" }, { id: "b", title: "B", parent: "a" }, { id: "c", title: "C", parent: "b" }] });
  assert.match(h.plan({ steps: [{ id: "a", parent: "c" }] }), /돌아서 자기에게 옴/);
  assert.match(h.plan({ steps: [{ id: "d", title: "D", parent: "c" }] }), /3단보다 깊음/);
});

test("단계와 부품은 이름 공간 하나를 쓴다", () => {
  const h = harness();
  h.plan({ steps: [{ id: "s1", title: "원인" }] });
  assert.match(h.draw({ ops: [{ id: "s1", kind: "box" }] }), /단계 id/);
  h.draw({ ops: [{ id: "a", kind: "box", label: "A" }] });
  assert.match(h.plan({ steps: [{ id: "a", title: "x" }] }), /부품 id/);
});

test("draw: edge 는 id 필수, 끝점은 만들 때만, 앞 op 가 거부되면 이유를 붙인다", () => {
  const h = harness();
  h.draw({ ops: [{ id: "a", kind: "box", label: "A" }, { id: "b", kind: "box", label: "B" }] });
  assert.match(h.draw({ ops: [{ kind: "edge", from: "a", to: "b" }] }), /id 'undefined' 모양이 틀림/);
  assert.equal(h.draw({ ops: [{ id: "e1", kind: "edge", from: "a", to: "b", label: "호출" }] }), "적용 1");
  assert.match(h.draw({ ops: [{ id: "e1", to: "a" }] }), /from·to 는 만들 때만 정함/);
  assert.match(h.draw({ ops: [{ id: "c", kind: "box", status: "nope" }, { id: "e2", kind: "edge", from: "c", to: "a" }] }), /e2 from 'c' 거부됨/);
});

test("draw: 목록 항목에는 화살표를 잇지 않는다", () => {
  const h = harness();
  h.draw({ ops: [{ id: "l", kind: "list" }, { id: "i", kind: "item", in: "l" }, { id: "a", kind: "box" }] });
  assert.match(h.draw({ ops: [{ id: "e", kind: "edge", from: "a", to: "i" }] }), /e to 'i' 은 목록 항목/);
});

test("draw: null 은 필드를 지우고, 받지 않는 필드는 알린다", () => {
  const h = harness();
  h.draw({ ops: [{ id: "a", kind: "box", label: "A", status: "fail", ref: "x.js:1" }] });
  const msg = h.draw({ ops: [{ id: "a", status: null, color: "red" }] });
  assert.match(msg, /무시한 필드: a\.color/);
  assert.equal(h.scene.items.a.status, undefined);
  assert.equal(h.scene.items.a.ref, "x.js:1");
});

test("draw: clear 는 ops 보다 먼저, 묶음을 지우면 자손과 화살표도 지운다", () => {
  const h = harness();
  h.plan({ steps: [{ id: "s1", title: "원인" }] });
  h.draw({ ops: [{ id: "g", kind: "group", label: "G" }, { id: "a", kind: "box", in: "g" }, { id: "b", kind: "box" }, { id: "e", kind: "edge", from: "a", to: "b" }] });
  h.draw({ ops: [{ id: "g", del: true }] });
  assert.deepEqual(Object.keys(h.scene.items).sort(), ["b", "s1"]);
  assert.match(h.draw({ clear: true, ops: [{ id: "b", label: "다시" }] }), /b 새 부품은 kind 필요/);
  assert.deepEqual(Object.keys(h.scene.items), ["s1"]);
});

test("draw: in 은 group(item 은 list·item)만, 순환과 4단 넘는 깊이는 거부", () => {
  const h = harness();
  h.draw({ ops: [{ id: "a", kind: "box" }, { id: "l", kind: "list", label: "목차" }] });
  assert.match(h.draw({ ops: [{ id: "x", kind: "box", in: "a" }] }), /in 'a' 은 box/);
  assert.match(h.draw({ ops: [{ id: "i", kind: "item", label: "1장" }] }), /item 은 in\(list\) 필요/);
  assert.equal(h.draw({ ops: [{ id: "i1", kind: "item", label: "1장", in: "l" }, { id: "i2", kind: "item", label: "1.1", in: "i1" }] }), "적용 2");
  h.draw({ ops: [{ id: "g1", kind: "group" }, { id: "g2", kind: "group", in: "g1" }, { id: "g3", kind: "group", in: "g2" }] });
  assert.match(h.draw({ ops: [{ id: "g1", in: "g3" }] }), /돌아서 자기에게 옴/);
  // 작업 묶음 안에 3단(영역 묶음 > 목록 > 하위 항목)까지 둔다
  assert.equal(h.draw({ ops: [{ id: "deep", kind: "box", in: "g3" }] }), "적용 1");
  assert.match(h.draw({ ops: [{ id: "g4", kind: "group", in: "g3" }, { id: "deeper", kind: "box", in: "g4" }] }), /deeper 4단보다 깊음/);
  h.draw({ ops: [{ id: "t", kind: "group", label: "작업" }, { id: "tl", kind: "list", in: "t" }, { id: "t1", kind: "item", in: "tl", label: "가 장" }] });
  assert.equal(h.draw({ ops: [{ id: "t11", kind: "item", in: "t1", label: "가.1" }] }), "적용 1");
});

test("draw: 내장 속성 이름(constructor 등)을 부품이나 kind 로 착각하지 않는다", () => {
  const h = harness();
  assert.match(h.draw({ ops: [{ id: "x", kind: "constructor", label: "X" }] }), /kind 'constructor' 모름/);
  assert.equal(h.plan({ steps: [{ id: "constructor", title: "C" }] }), "계획 1단계");
  h.draw({ ops: [{ id: "a", kind: "box" }] });
  assert.match(h.draw({ ops: [{ id: "e", kind: "edge", from: "toString", to: "a" }] }), /from 'toString' 없음/);
});

test("draw: 다른 id 로 같은 label 을 만들면 알린다", () => {
  const h = harness();
  h.draw({ ops: [{ id: "a", kind: "box", label: "parser.c" }] });
  assert.match(h.draw({ ops: [{ id: "p", kind: "box", label: "parser.c" }] }), /label 겹침: p\(=a\)/);
});

test("옛 그림: 새 작업 뒤 그림이 그대로면 그 작업의 다음 plan 결과에 한 번 알린다", () => {
  const h = harness(), MIN = 60_000;
  h.plan({ steps: [{ id: "a1", title: "첫 작업", status: "doing" }, { id: "a2", title: "마무리" }] }, 1000);
  h.draw({ ops: [{ id: "x", kind: "box", label: "옛 상자", status: "doing" }, { id: "y", kind: "box", label: "끝난 상자", status: "done" }, { id: "xy", kind: "edge", from: "x", to: "y", status: "doing" }] }, 2000);
  assert.equal(h.scene.view.drawT, 2000);
  assert.equal(h.scene.view.shapeT, 2000);
  assert.doesNotMatch(h.plan({ steps: [{ id: "a1", status: "done" }, { id: "a2", status: "doing" }] }, 3000), /drawing/);
  // 새 작업을 올린 호출 자체는 알리지 않는다(같은 메시지에 draw 가 뒤따를 수 있다)
  const t2 = 2000 + 60 * MIN;
  assert.equal(h.plan({ steps: [{ id: "a2", status: "done" }, { id: "b1", title: "둘째 작업", status: "doing" }, { id: "b2", title: "검증" }] }, t2), "계획 4단계 · 지금 b1");
  assert.equal(h.scene.view.taskT, t2);
  assert.ok(drawingStale(h.scene.view));
  const msg = h.plan({ steps: [{ id: "b1", status: "done" }, { id: "b2", status: "doing" }] }, t2 + MIN);
  assert.match(msg, /^계획 4단계 · 지금 b2 · The drawing on the board is from before this task's steps \(last redrawn 60 min before the task began\)/);
  assert.match(msg, /still marked doing, blocked or wait there: x\./); // 끝난 상자·선은 싣지 않는다
  assert.match(msg, /this message does not already draw it, add it to the drawing as a new group with your next tool calls \(clear:true only when the subject changed completely\)/);
  assert.match(msg, /routine steps such as commit and push need none/);
  assert.equal(h.scene.view.hintT, t2);
  assert.doesNotMatch(h.plan({ steps: [{ id: "b2", status: "doing", note: "다시" }] }, t2 + 2 * MIN), /drawing/); // 작업마다 한 번
  // 그 작업에서 그림을 쓰면(10초 뒤의 상태 갱신이라도) 옛 그림이 아니다. 다음 새 작업에서는 다시 알린다
  h.draw({ ops: [{ id: "x", status: "done" }] }, t2 + 3 * MIN);
  assert.ok(!drawingStale(h.scene.view));
  h.plan({ steps: [{ id: "b2", status: "done" }] }, t2 + 4 * MIN);
  h.plan({ steps: [{ id: "c1", title: "셋째", status: "doing" }, { id: "c2", title: "끝" }] }, t2 + 200 * MIN);
  assert.match(h.plan({ steps: [{ id: "c1", status: "done" }, { id: "c2", status: "doing" }] }, t2 + 201 * MIN), /last redrawn 4 h before the task began\)\. If this task/); // 상자를 모두 닫아 진행 중인 부품 목록은 없다
  assert.deepEqual(h.replay().view, h.scene.view);
});

test("옛 그림: 새 작업 앞뒤 10초 안에 내용을 바꾼 draw 는 그 작업의 그림이고, 옛 부품의 상태만 닫은 것은 아니다", () => {
  const h = harness(), t = 10 * 60_000;
  h.draw({ ops: [{ id: "x", kind: "box", label: "상자", status: "doing" }] }, 1000);
  // 같은 메시지에서 plan 뒤에 새 부품
  h.plan({ steps: [{ id: "a", title: "작업", status: "doing" }, { id: "b", title: "검증" }] }, t);
  h.draw({ ops: [{ id: "y", kind: "box", label: "새 상자" }] }, t + 5);
  assert.ok(!drawingStale(h.scene.view));
  assert.doesNotMatch(h.plan({ steps: [{ id: "a", status: "done" }, { id: "b", status: "doing" }] }, t + 1000), /drawing/);
  // plan 보다 먼저 온 새 부품(10초 안)
  h.plan({ steps: [{ id: "b", status: "done" }] }, 2 * t - 5000);
  h.draw({ ops: [{ id: "z", kind: "box", label: "다음 상자" }] }, 2 * t - 3000);
  h.plan({ steps: [{ id: "c", title: "다음 작업", status: "doing" }, { id: "d", title: "검증" }] }, 2 * t);
  assert.ok(!drawingStale(h.scene.view));
  // 새 작업과 같은 메시지에서 옛 부품의 상태만 닫으면(plan 앞뒤 모두) 옛 그림이다
  h.plan({ steps: [{ id: "c", status: "done" }, { id: "d", status: "done" }] }, 3 * t - 5000);
  h.draw({ ops: [{ id: "x", status: "done" }] }, 3 * t - 2000);
  h.plan({ steps: [{ id: "e", title: "또 다음", status: "doing" }, { id: "f", title: "검증" }] }, 3 * t);
  h.draw({ ops: [{ id: "y", status: "done", note: "끝" }] }, 3 * t + 500);
  assert.ok(drawingStale(h.scene.view));
  assert.match(h.plan({ steps: [{ id: "e", status: "done" }, { id: "f", status: "doing" }] }, 3 * t + 60_000), /from before this task's steps \(last redrawn 10 min before/);
  // 10초 넘게 앞에서 내용을 바꾼 것도 옛 그림이다
  h.plan({ steps: [{ id: "f", status: "done" }] }, 4 * t - 30_000);
  h.draw({ ops: [{ id: "w", kind: "box", label: "앞 작업 마지막 상자" }] }, 4 * t - DRAW_SLACK - 1);
  h.plan({ steps: [{ id: "g", title: "넷째", status: "doing" }, { id: "k", title: "검증" }] }, 4 * t);
  assert.ok(drawingStale(h.scene.view));
});

test("옛 그림: 새 작업은 새 단계 둘 이상으로 지금 단계가 옮겨 간 것(끝난 id 재사용은 됨, 덧붙이기·하위 단계·제목 다듬기·같은 id 두 번·거부는 아님)", () => {
  const h = harness();
  h.plan({ steps: [{ id: "s1", title: "읽기", status: "doing" }, { id: "s2", title: "고치기" }] }, 1000);
  h.draw({ ops: [{ id: "x", kind: "box", label: "상자", status: "doing" }] }, 2000);
  assert.equal(h.scene.view.taskT, 1000);
  h.plan({ steps: [{ id: "s1", status: "done" }, { id: "s2", status: "doing" }, { id: "s3", title: "시험 추가" }, { id: "s4", title: "문서" }] }, 300_000); // 진행 중에 덧붙임
  h.plan({ steps: [{ id: "s3", title: "시험 추가(파서)", status: "doing" }, { id: "s5", title: "하나 더" }] }, 500_000); // 열린 단계 제목 다듬기
  h.plan({ steps: [{ id: "n1", title: "새것", status: "doing" }, { id: "n1", title: "새것 다시" }] }, 600_000); // 같은 id 두 번
  h.plan({ steps: [{ id: "n2", title: "새것2", status: "doing" }, { id: "n3", title: "잘못된 부모", parent: "없음" }] }, 650_000); // 거부된 단계
  assert.equal(h.scene.view.taskT, 1000);
  // 끝난 단계의 id 를 새 제목으로 다시 쓰고 지금 단계를 옮기면 새 작업
  h.plan({ steps: ["s1", "s2", "s3", "s4", "s5", "n1", "n2"].map((id) => ({ id, status: "done" })) }, 700_000);
  h.plan({ steps: [{ id: "s1", title: "다른 작업 읽기", status: "doing" }, { id: "s2", title: "다른 작업 고치기" }] }, 800_000);
  assert.equal(h.scene.view.taskT, 800_000);
  // 한계: 앞 작업 단계를 진행 중으로 버려 둔 채 새 단계를 todo 로만 올리면 놓친다
  h.plan({ steps: [{ id: "m1", title: "버려 둔 뒤 새 작업" }, { id: "m2", title: "검증" }] }, 900_000);
  assert.equal(h.scene.view.taskT, 800_000);
  // 버려 둔 단계가 있어도 새 단계를 진행으로 두면 새 작업이다
  h.plan({ steps: [{ id: "k1", title: "새 작업", status: "doing" }, { id: "k2", title: "검증" }] }, 1_000_000);
  assert.equal(h.scene.view.taskT, 1_000_000);
  // 지금 단계를 하위 단계로 나눔(나눈 뒤로는 작업으로 짠 계획이라 위 단계를 옮기면 새 작업이므로 따로 본다)
  const s = harness();
  s.plan({ steps: [{ id: "s1", title: "읽기", status: "doing" }, { id: "s2", title: "고치기" }] }, 1000);
  s.plan({ steps: [{ id: "s1a", title: "A-1", parent: "s1", status: "doing" }, { id: "s1b", title: "A-2", parent: "s1" }] }, 2000);
  assert.equal(s.scene.view.taskT, 1000, "지금 단계를 나눔");
});

test("끝난 단계의 id 를 새 제목으로 다시 쓰면 같은 자리의 새 단계다(상태·시각·메모를 새로, 열린 단계의 제목 다듬기는 그대로)", () => {
  const h = harness();
  h.plan({ steps: [{ id: "s1", title: "읽기", status: "doing" }, { id: "s2", title: "고치기", note: "옛 메모" }] }, 1000);
  h.plan({ steps: [{ id: "s1", status: "done" }, { id: "s2", status: "doing" }] }, 2000);
  h.plan({ steps: [{ id: "s2", status: "done" }] }, 3000);
  const ord = h.scene.items.s2.ord;
  // phase2 10-27: 상태 없이 새 제목만 주면 올리자마자 끝으로 보였다
  h.plan({ steps: [{ id: "s1", title: "다른 작업 읽기", status: "doing" }, { id: "s2", title: "다른 작업 고치기" }] }, 600_000);
  const { s1, s2 } = h.scene.items;
  assert.equal(s2.status, "todo");
  assert.equal(s2.note, undefined);
  assert.equal(s2.endT, undefined);
  assert.equal(s2.ord, ord);
  assert.equal(s1.startT, 600_000); // 걸린 시간을 옛 시작부터 재지 않는다
  assert.equal(s2.bornT, 600_000); // 화면은 이 뒤의 파일·명령·메모만 이 단계의 것으로 센다
  // 끝나지 않은 단계의 제목 다듬기는 상태·시각을 그대로 둔다
  h.plan({ steps: [{ id: "s1", title: "다른 작업 읽기(파서)" }] }, 700_000);
  assert.equal(h.scene.items.s1.status, "doing");
  assert.equal(h.scene.items.s1.startT, 600_000);
});

test("옛 그림: 하위 에이전트가 도는 동안, 작업을 끝내는 호출, 그림이 없거나 비웠을 때는 알리지 않는다", () => {
  // 하위 에이전트(같은 세션 화판에 쓴다)
  const h = harness();
  h.plan({ steps: [{ id: "m1", title: "원인 찾기", status: "doing" }, { id: "m2", title: "수정" }] }, 1000);
  h.draw({ ops: [{ id: "sus", kind: "box", label: "의심", status: "doing" }] }, 2000);
  h.fact({ f: "agent-start", agent: "sub1", agentType: "Explore" }, 3000);
  h.plan({ steps: [{ id: "r1", title: "파일 읽기", status: "doing" }, { id: "r2", title: "보고" }] }, 40_000);
  assert.equal(h.scene.view.taskT, 1000);
  assert.ok(!drawingStale(h.scene.view));
  h.fact({ f: "agent-stop", agent: "sub1", agentType: "Explore" }, 70_000);
  h.plan({ steps: ["m1", "m2", "r1", "r2"].map((id) => ({ id, status: "done" })) }, 3_000_000);
  h.plan({ steps: [{ id: "k1", title: "다음 작업", status: "doing" }, { id: "k2", title: "검증" }] }, 3_600_000);
  assert.equal(h.scene.view.taskT, 3_600_000); // 끝난 뒤에는 다시 따진다
  // 작업을 끝내는 호출(지금 단계가 없어짐)에는 알리지 않는다
  assert.doesNotMatch(h.plan({ steps: [{ id: "k1", status: "done" }, { id: "k2", status: "done" }] }, 3_700_000), /drawing/);
  assert.equal(h.scene.view.hintT, undefined);
  // 그림이 없으면(그리기 알림 nudge 몫), 비웠으면 알리지 않는다
  const e = harness();
  e.plan({ steps: [{ id: "a", title: "작업", status: "doing" }, { id: "b", title: "검증" }] }, 1000);
  assert.doesNotMatch(e.plan({ steps: [{ id: "a", status: "done" }, { id: "b", status: "doing" }] }, 600_000), /drawing/);
  e.draw({ ops: [{ id: "x", kind: "box", label: "상자" }] }, 700_000);
  e.draw({ clear: true }, 800_000);
  assert.equal(e.scene.view.shapeT, 800_000);
  e.plan({ steps: [{ id: "b", status: "done" }, { id: "c", title: "다음", status: "doing" }, { id: "d", title: "검증" }] }, 900_000);
  assert.doesNotMatch(e.plan({ steps: [{ id: "c", status: "done" }, { id: "d", status: "doing" }] }, 1_000_000), /drawing/);
  // 옛 기록(시각 없음)은 옛 그림으로 보지 않는다
  assert.ok(!drawingStale({ dir: "RIGHT" }));
  assert.ok(drawingStale({ taskT: 50_000 }));
});

test("옛 그림: 대기로 시작한 작업도 열린 작업이고, 무시한 필드·같은 값은 내용 변경이 아니며, 늦게 온 하위 에이전트 시작은 끝과 짝짓는다", () => {
  const h = harness(), H = 3600_000;
  h.draw({ ops: [{ id: "x", kind: "box", label: "상자", status: "doing" }] }, 1000);
  // 승인부터 묻는 새 작업: 대기 단계는 지금 단계가 되지 않지만 작업은 열려 있다
  h.plan({ steps: [{ id: "w1", title: "적용 승인 받기", status: "wait" }, { id: "w2", title: "적용" }] }, H);
  assert.equal(h.scene.view.taskT, H);
  h.fact({ f: "prompt", text: "승인" }, H + 60_000);
  assert.match(h.plan({ steps: [{ id: "w1", note: "답 받음" }] }, H + 70_000), /from before this task's steps/);
  // 무시한 필드·같은 값을 다시 보낸 것은 내용 변경이 아니다(shapeT 그대로)
  h.draw({ ops: [{ id: "x", label: "상자" }, { id: "x", status: "done" }] }, H + 80_000);
  assert.equal(h.scene.view.shapeT, 1000);
  h.draw({ ops: [{ id: "x", label: "상자 이름 바꿈" }] }, H + 90_000);
  assert.equal(h.scene.view.shapeT, H + 90_000);
  // 하위 에이전트의 끝이 시작보다 먼저 도착해도 끝난 것으로 본다
  h.plan({ steps: [{ id: "w1", status: "done" }, { id: "w2", status: "done" }] }, 2 * H);
  h.fact({ f: "agent-stop", agent: "sub2", agentType: "Explore" }, 2 * H + 1000, 2 * H + 900);
  h.fact({ f: "agent-start", agent: "sub2", agentType: "Explore" }, 2 * H + 2000, 2 * H + 100);
  h.plan({ steps: [{ id: "v1", title: "다음 작업", status: "doing" }, { id: "v2", title: "검증" }] }, 3 * H);
  assert.equal(h.scene.view.taskT, 3 * H);
});

test("남은 단계: 새 작업을 올린 호출 결과에 앞 작업에서 열린 채 남은 단계를 한 번 알린다", () => {
  const h = harness();
  // phase2 처럼 앞 작업의 마지막 단계를 닫지 않고 끝냄
  h.plan({ steps: [{ id: "s1", title: "읽기", status: "doing" }, { id: "s2", title: "고치기" }, { id: "s3", title: "README 갱신" }] }, 1000);
  h.plan({ steps: [{ id: "s1", status: "done" }, { id: "s2", status: "done" }] }, 2000);
  const msg = h.plan({ steps: [{ id: "l1", title: "다음 작업", status: "doing" }, { id: "l2", title: "검증" }] }, 3000);
  assert.equal(h.scene.view.taskT, 3000);
  assert.equal(msg, '계획 5단계 · 지금 l1 · Steps still open from earlier work: s3 todo "README 갱신". ' +
    "Mark the finished ones done and remove the dropped ones (del:true); keep the ones still to do.");
  // 같은 작업의 다음 호출에는 다시 알리지 않는다
  assert.doesNotMatch(h.plan({ steps: [{ id: "l1", status: "done" }, { id: "l2", status: "doing" }] }, 4000), /still open/);
  // 지운 단계는 남지 않는다. 진행 단계도 싣고, 새 작업의 단계, 그 호출에서 닫은 단계, 일부러 열어 둔 대기·막힘은 싣지 않는다
  h.plan({ steps: [{ id: "s3", del: true }, { id: "l2", status: "done" }] }, 5000);
  h.plan({ steps: [{ id: "a1", title: "셋째", status: "doing" }, { id: "a2", title: "승인 받기" }, { id: "a3", title: "적용" }, { id: "a4", title: "막힌 일" }] }, 6000);
  h.plan({ steps: [{ id: "a2", status: "wait" }, { id: "a4", status: "blocked" }] }, 7000);
  const next = h.plan({ steps: [{ id: "a3", status: "done" }, { id: "b1", title: "넷째", status: "doing" }, { id: "b2", title: "검증" }] }, 8000);
  assert.match(next, /Steps still open from earlier work: a1 doing "셋째"\. /);
  assert.doesNotMatch(next.split("Steps still open")[1], /\b(a2|a3|a4|b1|b2|s3)\b/);
  // 남은 단계가 없으면 붙이지 않는다
  h.plan({ steps: ["a1", "a2", "a4", "b1", "b2"].map((id) => ({ id, status: "done" })) }, 9000);
  assert.equal(h.plan({ steps: [{ id: "c1", title: "다섯째", status: "doing" }, { id: "c2", title: "검증" }] }, 10_000), "계획 12단계 · 지금 c1");
});

test("남은 단계: 여섯 개까지 싣고, 하위 에이전트가 도는 동안은 알리지 않는다", () => {
  const h = harness();
  h.plan({ steps: Array.from({ length: 8 }, (_, i) => ({ id: `o${i}`, title: `옛 단계 ${i} 제목이 아주 길어서\n잘리는 경우`, status: i ? "todo" : "doing" })) }, 1000);
  const msg = h.plan({ steps: [{ id: "n1", title: "새 작업", status: "doing" }, { id: "n2", title: "검증" }] }, 2000);
  assert.doesNotMatch(msg, /\n/); // 결과 글은 한 줄
  assert.match(msg, /o0 doing "옛 단계 0 제목이 아주 길어서 잘리"/);
  assert.match(msg, /o5 todo "[^"]*" … \(8\)\. Mark/);
  assert.doesNotMatch(msg, /o6/);
  // 하위 에이전트가 도는 동안은 새 작업으로 보지 않으므로 알리지도 않는다
  h.fact({ f: "agent-start", agent: "sub1", agentType: "Explore" }, 3000);
  assert.doesNotMatch(h.plan({ steps: [{ id: "r1", title: "파일 읽기", status: "doing" }, { id: "r2", title: "보고" }] }, 4000), /still open/);
});

test("새 작업(작업 = 위 단계): 미리 올린 다음 작업을 하위 단계와 함께 시작하면 새 작업, 같은 작업의 다음 단계·평평한 계획의 다음 단계·지금 단계 나누기는 아님", () => {
  const h = harness();
  h.plan({ steps: [{ id: "t1", title: "견본", status: "doing" }, { id: "t1a", title: "읽기", parent: "t1", status: "doing" }, { id: "t1b", title: "만들기", parent: "t1" }, { id: "t2", title: "설계" }, { id: "t3", title: "구현" }] }, 1000);
  assert.equal(h.scene.view.taskT, 1000);
  h.plan({ steps: [{ id: "t1a", status: "done" }, { id: "t1b", status: "doing" }] }, 2000);
  assert.equal(h.scene.view.taskT, 1000, "같은 작업의 다음 단계");
  // t1 은 닫지 않았지만 하위 단계가 모두 끝났다. 미리 올린 t3 은 앞으로 할 작업이다. 둘 다 남은 단계로 알리지 않는다
  const msg = h.plan({ steps: [{ id: "t1b", status: "done" }, { id: "t2", status: "doing" }, { id: "t2a", title: "짜기", parent: "t2", status: "doing" }, { id: "t2b", title: "쓰기", parent: "t2" }] }, 3000);
  assert.equal(h.scene.view.taskT, 3000, "미리 올린 작업을 시작");
  assert.doesNotMatch(msg, /still open/);
  // 앞 작업에 열린 하위 단계가 남았으면 그것만 알린다
  h.plan({ steps: [{ id: "t3x", title: "남길 일", parent: "t2" }] }, 3500);
  const next = h.plan({ steps: [{ id: "t2a", status: "done" }, { id: "t2b", status: "done" }, { id: "t2", status: "done" }, { id: "t3", status: "doing" }, { id: "t3a", title: "고치기", parent: "t3", status: "doing" }] }, 4000);
  assert.equal(h.scene.view.taskT, 4000);
  assert.match(next, /Steps still open from earlier work: t3x todo "남길 일"\. /);
  assert.doesNotMatch(next.split("Steps still open")[1], /\b(t1|t2|t3|t3a)\b/);

  const flat = harness();
  flat.plan({ steps: [{ id: "a", title: "읽기", status: "doing" }, { id: "b", title: "고치기" }, { id: "c", title: "검증" }] }, 1000);
  flat.plan({ steps: [{ id: "a", status: "done" }, { id: "b", status: "doing" }] }, 2000);
  assert.equal(flat.scene.view.taskT, 1000, "평평한 계획의 다음 단계");
  flat.plan({ steps: [{ id: "b1", title: "서버", parent: "b", status: "doing" }, { id: "b2", title: "화면", parent: "b" }] }, 3000);
  assert.equal(flat.scene.view.taskT, 1000, "지금 단계를 하위 단계로 나눔");
});

test("새 작업(작업 = 위 단계): 견줄 대상은 마지막으로 진행으로 둔 단계의 작업. 지금 단계가 비었다가 같은 작업의 다음 단계, 지금 단계를 지우고 형제로, 닫기만 해 지금 단계가 옛 작업으로 돌아감은 새 작업이 아님", () => {
  // 지금 단계가 비었다가(차례 끝에 닫음) 같은 작업의 다음 하위 단계를 시작
  const a = harness();
  a.plan({ steps: [{ id: "t1", title: "작업" }, { id: "t1a", title: "하나", parent: "t1", status: "doing" }, { id: "t1b", title: "둘", parent: "t1" }] }, 1000);
  a.plan({ steps: [{ id: "t1a", status: "done" }] }, 2000);
  a.plan({ steps: [{ id: "t1b", status: "doing" }] }, 3000);
  assert.equal(a.scene.view.taskT, 1000, "지금 단계가 비었다가 같은 작업");
  // 지금 단계를 지우고 같은 작업의 형제로
  const b = harness();
  b.plan({ steps: [{ id: "t1", title: "작업", status: "doing" }, { id: "t1a", title: "하나", parent: "t1", status: "doing" }, { id: "t1b", title: "둘", parent: "t1" }] }, 1000);
  b.plan({ steps: [{ id: "t1a", del: true }, { id: "t1b", status: "doing" }] }, 2000);
  assert.equal(b.scene.view.taskT, 1000, "지금 단계를 지우고 형제로");
  // 앞 작업 t1 을 진행으로 남긴 채 t2 의 단계를 닫으면 지금 단계가 t1 로 돌아가지만 새 작업이 아니고, t2 의 다음 단계도 아니다
  const c = harness();
  c.plan({ steps: [{ id: "t1", title: "앞 작업", status: "doing" }, { id: "t1a", title: "하나", parent: "t1", status: "done" }, { id: "t2", title: "뒤 작업" }] }, 1000);
  c.plan({ steps: [{ id: "p", title: "가", parent: "t2", status: "doing" }, { id: "q", title: "나", parent: "t2" }] }, 2000);
  assert.equal(c.scene.view.taskT, 2000, "t2 시작은 새 작업");
  c.plan({ steps: [{ id: "p", status: "done" }] }, 3000);
  assert.equal(c.scene.view.taskT, 2000, "닫기만 함");
  c.plan({ steps: [{ id: "q", status: "doing" }] }, 4000);
  assert.equal(c.scene.view.taskT, 2000, "같은 작업의 다음 단계");
});

test("새 작업(작업 = 위 단계): 평평한 계획을 나중에 작업 아래로 묶거나, 마지막 작업 기록이 없는 앞 판 기록에서 같은 작업의 다음 단계는 새 작업이 아님", () => {
  const a = harness();
  a.plan({ steps: [{ id: "s1", title: "하나", status: "doing" }, { id: "s2", title: "둘" }, { id: "s3", title: "셋" }] }, 1000);
  a.plan({ steps: [{ id: "T", title: "작업", status: "doing" }, { id: "s1", parent: "T", status: "done" }, { id: "s2", parent: "T", status: "doing" }, { id: "s3", parent: "T" }] }, 2000);
  assert.equal(a.scene.view.taskT, 1000, "평평한 계획을 작업 아래로 묶음");
  // 1.7.0 앞 판 기록: view.taskTop 없이 지금 단계가 작업 아래에 있다
  const b = harness();
  b.plan({ steps: [{ id: "T", title: "작업", status: "doing" }, { id: "a", title: "하나", parent: "T", status: "doing" }, { id: "b", title: "둘", parent: "T" }] }, 1000);
  delete b.scene.view.taskTop;
  b.plan({ steps: [{ id: "a", status: "done" }, { id: "b", status: "doing" }] }, 2000);
  assert.equal(b.scene.view.taskT, 1000, "앞 판 기록의 같은 작업");
});

test("남은 단계(작업 = 위 단계): 위 단계를 할 일로 둔 채 하위 단계만 진행한 작업도 시작한 작업으로 보고 남은 하위 단계를 알린다", () => {
  const h = harness();
  h.plan({ steps: [{ id: "t1", title: "앞 작업" }, { id: "a1", title: "하나", parent: "t1", status: "doing" }, { id: "a2", title: "남은 일", parent: "t1" }, { id: "t2", title: "뒤 작업" }, { id: "t3", title: "그 뒤 작업" }] }, 1000);
  h.plan({ steps: [{ id: "a1", status: "done" }] }, 2000);
  const msg = h.plan({ steps: [{ id: "b1", title: "가", parent: "t2", status: "doing" }, { id: "b2", title: "나", parent: "t2" }] }, 3000);
  assert.equal(h.scene.view.taskT, 3000);
  assert.match(msg, /Steps still open from earlier work: a2 todo "남은 일"\. /);
  assert.doesNotMatch(msg.split("Steps still open")[1], /\b(t1|t2|t3|b1|b2)\b/);
});

test("새 작업(작업 = 위 단계): 미리 올린 다음 작업을 위 단계만 먼저 진행으로 열고 하위 단계를 다음 호출에 붙여도 연 때가 새 작업", () => {
  const h = harness();
  h.plan({ steps: [{ id: "t1", title: "앞 작업", status: "doing" }, { id: "t1a", title: "하나", parent: "t1", status: "doing" }, { id: "t1b", title: "남은 일", parent: "t1" }, { id: "t2", title: "뒤 작업" }, { id: "t3", title: "그 뒤 작업" }] }, 1000);
  const msg = h.plan({ steps: [{ id: "t1a", status: "done" }, { id: "t1", status: "done" }, { id: "t2", status: "doing" }] }, 2000);
  assert.equal(h.scene.view.taskT, 2000, "위 단계만 먼저 연 작업");
  assert.match(msg, /Steps still open from earlier work: t1b todo "남은 일"\. /);
  assert.doesNotMatch(msg.split("Steps still open")[1], /\b(t1|t2|t3|t1a)\b/);
  h.plan({ steps: [{ id: "t2a", title: "가", parent: "t2", status: "doing" }, { id: "t2b", title: "나", parent: "t2" }] }, 3000);
  assert.equal(h.scene.view.taskT, 2000, "하위 단계를 붙인 것은 같은 작업");
});

test("남은 단계(작업으로 짠 계획): 지금 작업 앞에 건너뛰고 남긴 할 일은 알린다(지금 작업 뒤에 미리 올린 작업을 빼는 것은 위 시험)", () => {
  // phase2 README 사례: 평평한 계획에서 한 단계만 나눈 뒤 셋째 단계를 할 일로 남기고 새 일을 시작
  const h = harness();
  h.plan({ steps: [{ id: "s1", title: "읽기", status: "doing" }, { id: "s2", title: "고치기" }, { id: "s3", title: "README 갱신" }] }, 1000);
  h.plan({ steps: [{ id: "s1a", title: "가", parent: "s1", status: "doing" }, { id: "s1b", title: "나", parent: "s1" }] }, 1500);
  h.plan({ steps: [{ id: "s1a", status: "done" }, { id: "s1b", status: "done" }, { id: "s1", status: "done" }, { id: "s2", status: "doing" }] }, 2000);
  h.plan({ steps: [{ id: "s2", status: "done" }] }, 2500);
  const msg = h.plan({ steps: [{ id: "l1", title: "새 일", status: "doing" }, { id: "l2", title: "검증" }, { id: "l3", title: "그 뒤 작업" }] }, 3000);
  assert.equal(h.scene.view.taskT, 3000);
  assert.match(msg, /Steps still open from earlier work: s3 todo "README 갱신"\. /);
});

test("note: 막힘·승인 대기는 단계 상태를 바꾸고, 지금 단계는 그대로 남는다", () => {
  const h = harness();
  h.plan({ steps: [{ id: "s", title: "고치기", status: "doing" }] });
  assert.equal(h.note({ text: "승인 받아야 함", kind: "wait" }), "기록 · s 승인 대기");
  assert.equal(currentStep(h.scene), "s");
  h.fact({ f: "prompt", text: "ok" }, 2000);
  assert.equal(h.scene.items.s.answered, true);
  assert.equal(h.scene.items.s.status, "wait");
  assert.equal(h.scene.timeline.at(-1).step, "s");
  h.plan({ steps: [{ id: "s", status: "doing" }] });
  assert.equal(h.scene.items.s.answered, undefined);
});

test("note: 마지막 단계를 끝낸 바로 뒤의 승인 대기·막힘은 방금 끝난 단계에 붙는다(한 응답에 함께 보낸 경우)", () => {
  const h = harness();
  h.plan({ steps: [{ id: "s1", title: "고치기", status: "doing" }, { id: "s2", title: "검증" }] });
  h.plan({ steps: [{ id: "s1", status: "done" }, { id: "s2", status: "doing" }] });
  h.plan({ steps: [{ id: "s2", status: "done" }] });
  assert.equal(currentStep(h.scene), null);
  assert.equal(h.note({ text: "커밋해도 될지 확인", kind: "wait" }), "기록 · s2 승인 대기(방금 끝난 단계)");
  assert.equal(h.scene.items.s2.status, "wait");
  assert.equal(h.scene.items.s1.status, "done");
  assert.equal(h.scene.timeline.at(-1).on, "s2");
  assert.deepEqual(h.replay().items, h.scene.items);
  // 사용자가 답하면 서버가 붙인 대기는 원래대로(끝) 돌아가고 지금 단계도 다시 없다
  assert.equal(currentStep(h.scene), "s2");
  h.fact({ f: "prompt", text: "승인" }, 5000);
  assert.equal(h.scene.items.s2.status, "done");
  assert.equal(h.scene.items.s2.back, undefined);
  assert.equal(currentStep(h.scene), null);
  assert.deepEqual(h.replay().items, h.scene.items);
  assert.deepEqual(h.replay().cur, h.scene.cur);
  // 가장 최근에 끝낸 단계가 실패면 그 단계에 붙인다(그 앞의 끝난 단계로 내려가지 않는다)
  const f = harness();
  f.plan({ steps: [{ id: "a", title: "가", status: "doing" }, { id: "b", title: "나" }] }, 1000);
  f.plan({ steps: [{ id: "a", status: "done" }, { id: "b", status: "doing" }] }, 2000);
  f.plan({ steps: [{ id: "b", status: "fail" }] }, 3000);
  assert.equal(f.note({ text: "도와주세요", kind: "blocked" }, 3001), "기록 · b 막힘(방금 끝난 단계)");
  assert.equal(f.scene.items.a.status, "done");
  // 진행을 거치지 않고 함께 끝낸 단계들 가운데서는 뒤 단계에 붙는다
  const k = harness();
  k.plan({ steps: [{ id: "a", title: "가", status: "doing" }, { id: "b", title: "나" }, { id: "c", title: "다" }] });
  k.plan({ steps: [{ id: "a", status: "done" }, { id: "b", status: "doing" }] }, 2000);
  k.plan({ steps: [{ id: "b", status: "done" }, { id: "c", status: "done" }] }, 3000);
  assert.equal(k.note({ text: "확인", kind: "wait" }, 3001), "기록 · c 승인 대기(방금 끝난 단계)");
  // 지난 답에서 끝낸 단계(마지막 사용자 입력보다 앞)는 다시 열지 않는다
  const m = harness();
  m.plan({ steps: [{ id: "a", title: "가", status: "doing" }] }, 1000);
  m.plan({ steps: [{ id: "a", status: "done" }] }, 2000);
  m.fact({ f: "prompt", text: "다음 일" }, 3000);
  assert.equal(m.note({ text: "확인", kind: "wait" }, 4000), "기록 (지금 단계 없음)");
  assert.equal(m.scene.items.a.status, "done");
  // 계획이 없으면 붙일 단계가 없다. 이유 메모(why)는 단계를 바꾸지 않는다
  const g = harness();
  assert.equal(g.note({ text: "기다림", kind: "wait" }), "기록 (지금 단계 없음)");
  h.plan({ steps: [{ id: "s2", status: "done" }] });
  h.note({ text: "이유", kind: "why" });
  assert.equal(h.scene.items.s2.status, "done");
  assert.equal(h.scene.timeline.at(-1).on, undefined);
});

test("작업 알림(sys) 입력은 제목이 되지 않고 승인 대기에 답한 것으로 치지 않는다", () => {
  const h = harness();
  h.plan({ steps: [{ id: "s", title: "고치기", status: "doing" }] });
  h.note({ text: "승인 받아야 함", kind: "wait" });
  h.fact({ f: "prompt", sys: true, text: "Background command completed" }, 2000);
  assert.equal(h.scene.sess.title, "");
  assert.equal(h.scene.items.s.answered, undefined);
  assert.equal(h.scene.sess.status, "working");
  assert.equal(h.scene.timeline.at(-1).sys, true);
  h.fact({ f: "prompt", text: "진짜 입력" }, 3000);
  assert.equal(h.scene.sess.title, "진짜 입력");
  assert.equal(h.scene.items.s.answered, true);
});

test("사실은 훅 시각 때 지금이던 단계에 붙는다", () => {
  const h = harness();
  h.plan({ steps: [{ id: "s1", title: "A", status: "doing" }], }, 1000);
  h.plan({ steps: [{ id: "s1", status: "done" }, { id: "s2", title: "B", status: "doing" }] }, 2000);
  h.fact({ f: "edit", tool: "Edit", path: "/w/a.js" }, 2100, 1500); // 늦게 도착했지만 s1 때 고친 것
  assert.equal(h.scene.timeline.at(-1).step, "s1");
});

test("실행: 끝이 먼저 와도 늦은 시작이 되돌리지 못하고, 단계는 시작 시각으로 채운다", () => {
  const h = harness();
  h.plan({ steps: [{ id: "a", title: "A", status: "doing" }] }, 10);
  h.plan({ steps: [{ id: "a", status: "done" }, { id: "b", title: "B", status: "doing" }] }, 20);
  h.fact({ f: "run-end", id: "r", dur: 5 }, 26, 25);
  h.fact({ f: "run-start", id: "r", cmd: "npm test" }, 27, 15);
  const r = h.scene.runs.r;
  assert.equal(r.state, "done");
  assert.equal(r.step, "a");
  assert.equal(r.start, 15);
  assert.equal(r.startMissing, undefined);
  assert.equal(h.scene.timeline.filter((e) => e.type === "run").length, 1);
});

test("실행: 정리 뒤에 도착한 시작은 열지 않고, 정리는 그보다 나중 시작한 실행을 닫지 않는다", () => {
  const h = harness();
  h.fact({ f: "stop" }, 21, 20);
  h.fact({ f: "run-start", id: "late" }, 22, 10);
  assert.equal(h.scene.runs.late.state, "unknown");
  assert.equal(h.scene.sess.status, "idle");
  h.fact({ f: "run-start", id: "new" }, 31, 30);
  h.fact({ f: "prompt", text: "x" }, 32, 25); // 늦게 온 입력(25)이 30 에 시작한 실행을 닫으면 안 된다
  assert.equal(h.scene.runs.new.state, "running");
});

test("실행: 승인 알림은 「승인 대기」, 세션 끝은 하위 에이전트 실행까지 닫는다", () => {
  const h = harness();
  h.fact({ f: "run-start", id: "m" }, 10);
  h.fact({ f: "run-start", id: "s", agent: "ag1" }, 11);
  h.fact({ f: "notify", ntype: "permission_prompt", text: "Bash 승인" }, 12);
  assert.equal(h.scene.runs.m.state, "wait");
  assert.equal(h.scene.sess.status, "input");
  h.fact({ f: "end", reason: "other" }, 20);
  assert.equal(h.scene.runs.m.state, "unknown");
  assert.equal(h.scene.runs.s.state, "unknown");
  assert.equal(h.scene.sess.status, "ended");
});

test("늦게 온 승인 알림은 그 뒤에 바뀐 세션 상태를 되돌리지 않는다", () => {
  const h = harness();
  h.fact({ f: "run-start", id: "r" }, 11, 10);
  h.fact({ f: "run-end", id: "r" }, 31, 30);
  h.fact({ f: "notify", ntype: "permission_prompt" }, 32, 20); // 실행이 끝나기 전에 떴던 알림이 늦게 왔다
  assert.equal(h.scene.sess.status, "working");
  h.fact({ f: "notify", ntype: "permission_prompt" }, 41, 40);
  assert.equal(h.scene.sess.status, "input");
});

test("수정 사실은 ref 가 같은 파일인 부품에 「수정됨」을 붙이고, 다음 입력에서 내린다", () => {
  const h = harness();
  h.fact({ f: "start", cwd: "/w/proj" });
  h.draw({ ops: [{ id: "a", kind: "box", ref: "src/a.js:12" }, { id: "b", kind: "box", ref: "./src/b.js" }] });
  h.fact({ f: "edit", tool: "Edit", path: "/w/proj/src/a.js" });
  assert.equal(h.scene.items.a.edited, true);
  assert.equal(h.scene.items.b.edited, undefined);
  h.fact({ f: "prompt", text: "다음" });
  assert.equal(h.scene.items.a.edited, undefined);
});

test("ids: 이름표와 label 앞부분을 한 줄로", () => {
  const h = harness();
  h.plan({ steps: [{ id: "s1", title: "원인 찾기", status: "doing" }] });
  h.draw({ ops: [{ id: "a", kind: "box", label: "parser.c", status: "doing" }, { id: "b", kind: "box" }, { id: "e1", kind: "edge", from: "a", to: "b" }] });
  assert.equal(idsLine(h.scene), 'plan: s1 "원인 찾기" doing | draw: a "parser.c" box doing, b box, e1 a>b edge');
});

test("ref 에 줄바꿈 같은 제어 문자는 받지 않는다(복사해 터미널에 붙이면 명령이 된다)", () => {
  const h = harness();
  assert.match(h.draw({ ops: [{ id: "a", kind: "box", ref: "src/a.c:1\nrm -rf ~" }] }), /제어 문자 없는/);
  assert.match(h.note({ text: "x", ref: "a\rb" }), /제어 문자 없는/);
});

test("__proto__ 는 이름표로 받지 않는다", () => {
  const h = harness();
  assert.match(h.draw({ ops: [{ id: "__proto__", kind: "box" }] }), /모양이 틀림/);
  assert.match(h.plan({ steps: [{ id: "__proto__", title: "x" }] }), /모양이 틀림/);
});

test("하위 에이전트가 끝나면 그 에이전트가 열어 둔 실행을 닫는다", () => {
  const h = harness();
  h.fact({ f: "run-start", id: "r1", agent: "ag" }, 10);
  h.fact({ f: "run-start", id: "r2", agent: "other" }, 11);
  h.fact({ f: "agent-stop", agent: "ag" }, 20);
  assert.equal(h.scene.runs.r1.state, "unknown");
  assert.equal(h.scene.runs.r2.state, "running");
});

test("다른 LLM 실행: 앞·뒤 실행 모두 도는 동안 세고, 뒤에서 실행은 끝 알림·멈춤·에이전트 끝·세션 끝으로 닫으며, 두 시간 지난 것은 세지 않는다", () => {
  const h = harness(), H = 3600_000, ids = (now) => llmRunning(h.scene, now).map((r) => r.id);
  h.fact({ f: "run-start", id: "c1", cmd: "codex exec a", llm: "Codex" }, 10);
  h.fact({ f: "run-start", id: "p1", cmd: "ls" }, 11);
  assert.deepEqual(ids(20), ["c1"]);
  assert.equal(h.scene.runs.c1.llm, "Codex");
  assert.equal(h.scene.runs.p1.llm, undefined);
  // 차례 중에 온 작업 알림은 앞에서 도는 LLM 명령을 닫지 않는다(다른 앞 실행은 닫는다, 예전 그대로)
  h.fact({ f: "prompt", sys: true, text: "다른 일 끝" }, 25);
  assert.equal(h.scene.runs.c1.state, "running");
  assert.equal(h.scene.runs.p1.state, "unknown");
  // 뒤에서 실행으로 넘어가도 돈다
  h.fact({ f: "run-end", id: "c1", cmd: "codex exec a", bg: true, task: "b1", dur: 5, llm: "Codex" }, 30);
  assert.equal(h.scene.runs.c1.state, "background");
  assert.deepEqual(ids(40), ["c1"]);
  // 시작을 잃어도 끝 사실로 표시되고, 이름마다 센다
  h.fact({ f: "run-end", id: "c2", cmd: "gemini -p b", bg: true, task: "b2", dur: 5, llm: "Gemini" }, 50);
  assert.deepEqual(ids(60), ["c1", "c2"]);
  assert.deepEqual(llmCounts(llmRunning(h.scene, 60)), [["Codex", 1], ["Gemini", 1]]);
  assert.deepEqual(ids(50 + 2 * H + 1), [], "끝을 잃은 것은 두 시간 뒤");
  // 끝 알림이 뒤로 넘긴 결과보다 먼저 와도 닫힌 채다(결과는 작업 번호만 더한다)
  h.fact({ f: "run-start", id: "r1", llm: "Codex" }, 62);
  h.fact({ f: "prompt", sys: true, text: "끝", run: "r1", end: "done" }, 64);
  h.fact({ f: "run-end", id: "r1", bg: true, task: "br", dur: 1, llm: "Codex" }, 63);
  assert.equal(h.scene.runs.r1.state, "done");
  assert.equal(h.scene.runs.r1.task, "br");
  // 시작 사실도 걸린 시간도 없으면 뒤로 넘긴 때부터 센다
  h.fact({ f: "run-end", id: "n1", bg: true, llm: "Codex" }, 70);
  assert.deepEqual(ids(71), ["c1", "c2", "n1"]);
  h.fact({ f: "prompt", sys: true, text: "끝", run: "n1", end: "done" }, 72);
  // 알림이 정리를 앞당긴 뒤 늦게 온 LLM 시작은 그래도 돈다(다른 명령은 「알 수 없음」)
  h.fact({ f: "prompt", sys: true, text: "다른 일" }, 80);
  h.fact({ f: "run-start", id: "l1", llm: "Codex" }, 75);
  h.fact({ f: "run-start", id: "l2" }, 76);
  assert.equal(h.scene.runs.l1.state, "running");
  assert.equal(h.scene.runs.l2.state, "unknown");
  h.fact({ f: "run-end", id: "l1", dur: 1, llm: "Codex" }, 81);
  // 끝 알림: 그 실행만 닫고, 걸린 시간은 알림까지다
  h.fact({ f: "prompt", sys: true, text: "끝", run: "c1", end: "done" }, 1000);
  assert.equal(h.scene.runs.c1.state, "done");
  assert.equal(h.scene.runs.c1.end, 1000);
  assert.equal(h.scene.runs.c1.dur, 990);
  assert.deepEqual(ids(1001), ["c2"]);
  h.fact({ f: "prompt", sys: true, text: "실패", run: "c2", end: "fail" }, 1100);
  assert.equal(h.scene.runs.c2.state, "fail");
  assert.deepEqual(ids(1101), []);
  // 이미 끝난 실행·없는 번호는 그대로
  h.fact({ f: "prompt", sys: true, text: "또", run: "c1", end: "fail" }, 1200);
  assert.equal(h.scene.runs.c1.state, "done");
  h.fact({ f: "prompt", sys: true, text: "없음", run: "__proto__" }, 1300);
  // 멈춤(TaskStop): 작업 번호로 찾아 닫는다. 끝난 실행과 다른 번호는 건드리지 않는다
  h.fact({ f: "run-start", id: "s1", llm: "Codex" }, 1400);
  h.fact({ f: "run-end", id: "s1", bg: true, task: "bs", llm: "Codex" }, 1410);
  h.fact({ f: "run-stop", task: "다른 번호" }, 1420);
  assert.deepEqual(ids(1421), ["s1"]);
  h.fact({ f: "run-stop", task: "bs" }, 1500);
  assert.equal(h.scene.runs.s1.state, "stopped");
  assert.equal(h.scene.runs.s1.dur, 100);
  assert.deepEqual(ids(1501), []);
  h.fact({ f: "run-stop", task: "b1" }, 1510);
  assert.equal(h.scene.runs.c1.state, "done");
  // 하위 에이전트가 끝나면 그 에이전트의 뒤에서 실행만 닫는다
  h.fact({ f: "run-start", id: "a1", llm: "Codex", agent: "ag" }, 1600);
  h.fact({ f: "run-end", id: "a1", bg: true, llm: "Codex", agent: "ag" }, 1610);
  h.fact({ f: "run-start", id: "a2", llm: "Claude", agent: "other" }, 1620);
  h.fact({ f: "run-end", id: "a2", bg: true, llm: "Claude", agent: "other" }, 1630);
  h.fact({ f: "agent-stop", agent: "ag" }, 1700);
  assert.equal(h.scene.runs.a1.state, "unknown");
  assert.equal(h.scene.runs.a1.dur, 100);
  assert.deepEqual(ids(1701), ["a2"]);
  // 세션이 끝나면 닫고, 같은 세션을 다시 열어도 되살아나지 않는다
  h.fact({ f: "end" }, 1800);
  assert.deepEqual(ids(1801), []);
  assert.equal(h.scene.runs.a2.state, "unknown");
  h.fact({ f: "start", source: "resume" }, 1900);
  assert.deepEqual(ids(1901), []);
  // 찾기로 찾을 수 있다(앞 200자에 이름이 없어도)
  assert.match(entryText(h.scene, { type: "run", id: "a2" }), /Claude/);
  assert.doesNotMatch(entryText(h.scene, { type: "run", id: "p1" }), /Codex|Claude/);
});

test("하위 에이전트 이름표: 시작·설명·끝을 도착 순서와 상관없이 합치고, 도는 것만 세며, 재생도 같다", () => {
  const h = harness(), H = 3600_000;
  // 설명(Agent 도구 결과)이 시작보다 먼저 온다
  h.fact({ f: "agent-call", agent: "a1", desc: "로그 원인 찾기", agentType: "general-purpose" }, 10);
  h.fact({ f: "agent-start", agent: "a1", agentType: "general-purpose" }, 20);
  h.fact({ f: "agent-start", agent: "w1", agentType: "workflow-subagent", desc: "review:bugs" }, 30);
  // 끝이 시작보다 먼저 온 에이전트는 돌지 않는다
  h.fact({ f: "agent-stop", agent: "w2", agentType: "workflow-subagent", desc: "review:perf" }, 40, 35);
  h.fact({ f: "agent-start", agent: "w2", agentType: "workflow-subagent" }, 41, 31);
  assert.deepEqual(h.scene.agents.a1, { id: "a1", type: "general-purpose", desc: "로그 원인 찾기", startT: 20 });
  assert.equal(h.scene.agents.w2.desc, "review:perf");
  assert.equal(h.scene.agents.w2.stopT, 35);
  assert.equal(h.scene.timeline.filter((e) => e.f === "agent-call").length, 0, "설명은 타임라인 줄을 만들지 않는다");
  assert.deepEqual(agentsRunning(h.scene, 100).map((a) => a.id), ["a1", "w1"]);
  h.fact({ f: "agent-stop", agent: "a1", agentType: "general-purpose", last: "찾음" }, 200);
  assert.deepEqual(agentsRunning(h.scene, 300).map((a) => a.id), ["w1"]);
  assert.deepEqual(agentsRunning(h.scene, 30 + 2 * H + 1), [], "끝을 잃은 것은 두 시간 뒤 돌지 않는 것으로 본다");
  const start = h.scene.timeline.find((e) => e.f === "agent-start" && e.agent === "a1");
  assert.equal(entryText(h.scene, start), "로그 원인 찾기 general-purpose", "찾기에 설명이 들어간다");
  // 모양이 틀린 사실은 이름표를 만들지 않는다
  h.fact({ f: "agent-call", agent: "__proto__", desc: "x" }, 400);
  h.fact({ f: "agent-call", agent: "a3", desc: { no: 1 } }, 401);
  assert.equal(Object.hasOwn(h.scene.agents, "__proto__"), false);
  assert.equal(h.scene.agents.a3.desc, undefined);
  assert.deepEqual(h.replay().agents, h.scene.agents);
  h.fact({ f: "end", reason: "exit" }, 500);
  assert.deepEqual(agentsRunning(h.scene, 600), [], "세션이 끝나면 돌지 않는다");
  // 같은 세션을 다시 열어도 끝을 잃은 에이전트(w1)는 되살아나지 않고, 끝난 에이전트를 이어 돌리면 다시 돈다
  h.fact({ f: "start", source: "resume" }, 700);
  assert.deepEqual(agentsRunning(h.scene, 800), []);
  h.fact({ f: "agent-start", agent: "a1", agentType: "general-purpose" }, 900);
  assert.deepEqual(agentsRunning(h.scene, 1000).map((a) => a.id), ["a1"]);
  assert.deepEqual(h.replay().agents, h.scene.agents);
});

test("이어받기 문구: 설정한 문구·인계 문서 경로에서 키를 읽고, 설정이 없으면 읽지 않으며, 앞 대화(prev)는 처음 한 번만 남긴다", () => {
  const r = resumeRule(LEGACY_RESUME);
  assert.equal(r.prompt("핸드온 anytaskview — 02 끝"), "anytaskview");
  assert.equal(r.prompt("  핸드온   phase2, 이어서"), "phase2");
  assert.equal(r.prompt("핸드오프"), null);
  assert.equal(r.prompt("이전 핸드온 phase2"), null, "맨 앞만 본다");
  assert.equal(r.path("/home/u/notes/pages/handoff/issue-1234.md"), "issue-1234");
  assert.equal(r.path("/home/u/handoff.md"), null);
  // 다른 사람의 문구: 「continue #<키>」, 인계 문서는 쓰지 않음
  const o = resumeRule({ phrase: "continue #<키>" });
  assert.equal(o.prompt("continue #auth-v2 please"), "auth-v2");
  assert.equal(o.prompt("continue # auth"), null, "<키> 앞이 붙어 있으면 붙여 쓴 것만");
  assert.equal(o.path("/x/handoff/k.md"), null);
  // <키> 뒤에 글이 있는 문구는 그 글까지 맞춰 본다
  const b = resumeRule({ phrase: "이어 [<키>]" });
  assert.deepEqual([b.prompt("이어 [alpha]"), b.prompt("이어  [alpha] 하자"), b.prompt("이어 alpha")], ["alpha", "alpha", null]);
  const w = resumeRule({ phrase: "핸드온 <키> 이어서" });
  assert.deepEqual([w.prompt("핸드온 kk 이어서 하자"), w.prompt("핸드온 kk")], ["kk", null]);
  assert.equal(resumeRule(null).prompt("핸드온 k1"), null, "설정이 없으면 읽지 않는다");
  assert.equal(checkResume(null), null);
  assert.equal(checkResume({ phrase: "핸드온 <키>", doc: "" }), null);
  for (const bad of [{ phrase: "핸드온" }, { phrase: "<키> 이어서" }, { phrase: "a <키> <키>" }, { phrase: "핸드온 <키>", doc: "/handoff/x.md" }, { phrase: "핸드온\n<키>" }, "핸드온 <키>"]) {
    assert.ok(checkResume(bad), `거부: ${JSON.stringify(bad)}`);
  }
  const h = harness(r);
  h.fact({ f: "start", source: "clear", prev: "OLD-1" });
  h.fact({ f: "start", source: "compact", prev: "OTHER" });
  assert.equal(h.scene.meta.prev, "OLD-1", "처음 것만");
  h.fact({ f: "prompt", text: "핸드온 k1" });
  assert.equal(h.scene.meta.handoff, "k1");
  h.fact({ f: "prompt", text: "핸드온 k2" });
  assert.equal(h.scene.meta.handoff, "k1", "첫 입력에서만 읽는다");
  h.fact({ f: "edit", tool: "Write", path: "/m/pages/handoff/k3.md" });
  assert.equal(h.scene.meta.handoff, "k3", "인계 문서를 쓰면 그 키를 갖는다");
  const none = harness();
  none.fact({ f: "prompt", text: "핸드온 k1" });
  none.fact({ f: "edit", tool: "Write", path: "/m/pages/handoff/k3.md" });
  assert.equal(none.scene.meta.handoff, undefined, "설정이 없으면 키를 남기지 않는다");
  const bad = harness();
  bad.fact({ f: "start", prev: "../x" });
  assert.equal(bad.scene.meta.prev, undefined, "세션 id 모양이 아니면 받지 않는다");
  assert.deepEqual(h.replay().meta, h.scene.meta, "재생도 같다");
});


test("같은 글 번호(cid): 만료된 글과 번호가 같으면 새로 넣는다(Claude 에 가지 않았으므로)", () => {
  const sc = newScene();
  const ctx = { t: 1000, seq: 1 };
  const X = "xxxxxxxx-0000-4000-8000-000000000001";
  applyRes(sc, evalSend(sc, { kind: "comment", text: "글", cid: X }, ctx, "m1").res);
  assert.equal(evalSend(sc, { kind: "comment", text: "글", cid: X }, ctx, "m2").done, true, "대기 중이면 이미 받음");
  applyRes(sc, expireMsgs(sc, [], "30분 동안 못 보내 만료", 10 * 60 * 60_000));
  const again = evalSend(sc, { kind: "comment", text: "글", cid: X }, ctx, "m2");
  assert.equal(again.res.find((r) => r.k === "msg")?.v.mid, "m2");
});

test("draw: 표·상자 모양·아이콘을 받고 한도·모르는 값은 거부한다", () => {
  const h = harness();
  assert.equal(h.draw({ ops: [
    { id: "t", kind: "table", label: "비교", status: "wait", cols: ["방안", "위험"], rows: [["색인", "쓰기 느려짐"], ["캐시"]], note: "추천: 색인" },
    { id: "d", kind: "box", label: "판단", shape: "diamond", icon: "db" },
    { id: "m", kind: "mermaid", src: "pie\n  \"A\" : 1", status: "doing" },
  ] }), "적용 3");
  assert.deepEqual(h.scene.items.t.rows, [["색인", "쓰기 느려짐"], ["캐시"]]);
  assert.equal(h.scene.items.d.shape, "diamond");
  assert.equal(h.scene.items.m.status, "doing");
  assert.deepEqual(h.replay().items, h.scene.items, "재생도 같다");
  // 모르는 모양·아이콘, 칸이 너무 많거나 긴 표, 글이 아닌 칸
  const msg = h.draw({ ops: [
    { id: "x1", kind: "box", shape: "star" },
    { id: "x2", kind: "box", icon: "rocket" },
    { id: "x3", kind: "table", cols: Array(9).fill("c") },
    { id: "x4", kind: "table", rows: [["가".repeat(121)]] },
    { id: "x5", kind: "table", rows: Array(41).fill(["a"]) },
    { id: "x6", kind: "table", rows: [[1, 2]] },
    { id: "x7", kind: "table", rows: "a" },
  ] });
  assert.match(msg, /^적용 0 · 거부 7/);
  assert.match(msg, /shape 'star' 모름/);
  assert.match(msg, /icon 'rocket' 모름/);
  // 표에만 있는 필드는 다른 종류에서 무시하고 알린다. null 은 지운다
  assert.match(h.draw({ ops: [{ id: "d", rows: [["a"]] }] }), /무시한 필드: d\.rows/);
  h.draw({ ops: [{ id: "d", shape: null, icon: null }, { id: "t", rows: null }] });
  assert.equal(h.scene.items.d.shape, undefined);
  assert.equal(h.scene.items.d.icon, undefined);
  assert.equal(h.scene.items.t.rows, undefined);
  // 표·Mermaid 는 상태를 받으므로 막힘 메모가 그 상태를 바꾼다
  assert.doesNotMatch(h.note({ text: "자료 없음", kind: "blocked", on: "m" }), /상태가 없음/);
  assert.equal(h.scene.items.m.status, "blocked");
});

test("승인 대기: 사용자 입력이면 단계와 그림 부품의 대기를 「답 받음」 으로, 상태가 바뀌거나 새 대기 메모면 다시 묻는다", () => {
  const h = harness();
  h.fact({ f: "start", cwd: "/w" });
  h.plan({ steps: [{ id: "s1", title: "고르기", status: "wait" }] });
  h.draw({ ops: [{ id: "opt", kind: "table", label: "방안", status: "wait" }, { id: "b", kind: "box", status: "wait" }, { id: "e", kind: "edge", from: "opt", to: "b", status: "wait" }] });
  h.fact({ f: "prompt", text: "2번으로" });
  assert.deepEqual(["s1", "opt", "b", "e"].map((id) => !!h.scene.items[id].answered), [true, true, true, false], "선의 대기 무늬는 그대로");
  assert.deepEqual(h.replay().items, h.scene.items);
  // 상태가 바뀌었다가 다시 대기가 되면 새 질문이다
  h.draw({ ops: [{ id: "b", status: "doing" }] });
  h.draw({ ops: [{ id: "b", status: "wait" }] });
  assert.equal(h.scene.items.b.answered, undefined);
  // 이미 답 받은 대기에 새 승인 대기 메모가 오면 다시 묻는다(단계·부품 모두)
  h.note({ text: "하나 더 고르기", kind: "wait", on: "opt" });
  h.note({ text: "다시 승인", kind: "wait", on: "s1" });
  assert.equal(h.scene.items.opt.answered, undefined);
  assert.equal(h.scene.items.s1.answered, undefined);
  // 같은 상태여도 승인 대기를 다시 보내면 새 질문이다(부품·단계)
  h.fact({ f: "prompt", text: "네" });
  h.draw({ ops: [{ id: "opt", status: "wait", rows: [["새 안"]] }] });
  h.plan({ steps: [{ id: "s1", status: "wait" }] });
  assert.equal(h.scene.items.opt.answered, undefined);
  assert.equal(h.scene.items.s1.answered, undefined);
  // 작업 알림(sys)은 사용자 입력이 아니다
  h.fact({ f: "prompt", text: "<task-notification>", sys: true });
  assert.equal(h.scene.items.opt.answered, undefined);
});

test("도형 옮기기(move): 놓기·제자리로·모두 되돌리기, 단계·선·목록 항목은 옮기지 않고, 묶음이 바뀌면 자리를 버린다", () => {
  const h = harness();
  const move = (input) => { const out = evalMove(h.scene, input); applyRes(h.scene, JSON.parse(JSON.stringify(out.res))); h.log.push(out.res); return out.msg; };
  h.plan({ steps: [{ id: "s1", title: "단계" }] });
  h.draw({ ops: [{ id: "g", kind: "group", label: "묶음" }, { id: "a", kind: "box", label: "가", in: "g" }, { id: "b", kind: "box" }, { id: "e", kind: "edge", from: "a", to: "b" }, { id: "l", kind: "list" }, { id: "i", kind: "item", in: "l", label: "항목" }] });
  assert.equal(move({ id: "a", x: 12.4, y: 40 }), "a 옮김");
  assert.deepEqual(h.scene.items.a.pos, { x: 12, y: 40 });
  assert.equal(move({ id: "a", x: 12, y: 40 }), "그대로");
  for (const id of ["s1", "e", "i", "없음"]) assert.equal(move({ id, x: 1, y: 1 }), "옮길 수 없는 부품");
  assert.match(move({ id: "b", x: -1, y: 0 }), /자리는 0~/);
  assert.match(move({ id: "b", x: 1, y: Infinity }), /자리는 0~/);
  move({ id: "b", x: 100, y: 0 });
  move({ id: "g", x: 5, y: 5 });
  // Claude 가 다른 것을 고쳐도 자리는 남고, 묶음을 바꾸면 버린다
  h.draw({ ops: [{ id: "b", label: "나" }, { id: "a", status: "doing" }] });
  assert.deepEqual([h.scene.items.a.pos, h.scene.items.b.pos], [{ x: 12, y: 40 }, { x: 100, y: 0 }]);
  h.draw({ ops: [{ id: "a", in: null }] });
  assert.equal(h.scene.items.a.pos, undefined);
  // 끄는 사이 묶음이 바뀌었으면(요청에 실은 in 과 다름) 받지 않는다
  assert.equal(move({ id: "b", x: 5, y: 5, in: "g" }), "그사이 묶음이 바뀌어 옮기지 않음");
  assert.deepEqual(h.scene.items.b.pos, { x: 100, y: 0 });
  assert.equal(move({ id: "b", x: 6, y: 5, in: null }), "b 옮김");
  assert.equal(move({ id: "b", x: null }), "b 자동 자리로");
  assert.equal(h.scene.items.b.pos, undefined);
  assert.equal(move({ all: true }), "자동 배치로 1개");
  assert.equal(h.scene.items.g.pos, undefined);
  assert.equal(move({ all: true }), "옮긴 도형 없음");
  assert.deepEqual(h.replay().items, h.scene.items);
});

test("찾기 재료: 타임라인 줄·부품의 글, 낱말 모두 담기(대소문자 무시), 첫 낱말 둘레 앞부분", () => {
  const h = harness();
  h.plan({ steps: [{ id: "s1", title: "원인 찾기", note: "파서" }] });
  h.draw({ ops: [{ id: "t", kind: "table", label: "비교", cols: ["안"], rows: [["Redis 캐시"]] }] });
  h.fact({ f: "run-start", id: "r1", cmd: "npm test", desc: "시험 돌리기" });
  h.fact({ f: "edit", tool: "Edit", path: "/w/src/App.js", lines: "3" });
  h.note({ text: "빈 줄에서만 재현", kind: "why", on: "s1" });
  const [run, edit, note] = h.scene.timeline.filter((e) => e.type !== "fact" || e.f === "edit");
  assert.equal(entryText(h.scene, run), "시험 돌리기 npm test");
  assert.equal(entryText(h.scene, edit), "/w/src/App.js:3");
  assert.equal(entryText(h.scene, note), "빈 줄에서만 재현 (s1)");
  assert.equal(itemText(h.scene.items.t), "비교 안 Redis 캐시");
  assert.equal(itemText(h.scene.items.s1), "원인 찾기 파서");
  const q = searchTerms("  app.JS   src ");
  assert.deepEqual(q, ["app.js", "src"]);
  assert.ok(matchAll("/w/src/App.js:3", q));
  assert.ok(!matchAll("/w/src/Main.js", q));
  assert.ok(!matchAll("무엇이든", []));
  assert.equal(snippet("가".repeat(100) + "찾는말" + "나".repeat(300), ["찾는말"]).slice(0, 42), "…" + "가".repeat(40) + "찾");
});

test("조용함(quiet): 작업 중이고 도는 명령·하위 에이전트가 없을 때만 쉼으로, 다음 사건에 다시 작업 중", () => {
  const h = harness();
  h.fact({ f: "prompt", text: "x" }, 1000);
  h.fact({ f: "run-start", id: "r1", cmd: "make" }, 2000);
  assert.equal(h.fact({ f: "quiet" }, 3000), "그대로", "명령이 돈다");
  h.fact({ f: "run-end", id: "r1" }, 4000);
  h.fact({ f: "agent-start", agent: "a1", agentType: "Explore" }, 5000);
  assert.equal(h.fact({ f: "quiet" }, 6000), "그대로", "하위 에이전트가 돈다");
  h.fact({ f: "agent-stop", agent: "a1", agentType: "Explore" }, 7000);
  assert.equal(h.fact({ f: "quiet" }, 8000), "기록");
  assert.equal(h.scene.sess.status, "idle");
  assert.equal(h.scene.sess.lastT, 7000, "조용한 것은 활동이 아니다");
  assert.equal(h.scene.timeline.at(-1).f, "quiet");
  assert.equal(h.fact({ f: "quiet" }, 9000), "그대로", "이미 쉼");
  h.fact({ f: "run-start", id: "r2", cmd: "ls" }, 10000);
  assert.equal(h.scene.sess.status, "working");
  assert.deepEqual(h.replay().sess, h.scene.sess);
});

test("조용함: 끝을 잃은 명령은 두 시간 뒤 기다리지 않고, 승인된 명령(wait)도 기다리며, 늦은 사건 시각이면 쓰지 않는다", () => {
  const H = 3600_000, h = harness();
  h.fact({ f: "prompt", text: "x" }, 1000);
  h.fact({ f: "run-start", id: "r1", cmd: "make" }, 2000);
  assert.equal(h.fact({ f: "quiet" }, 2000 + 2 * H - 1), "그대로");
  assert.equal(h.fact({ f: "quiet" }, 2000 + 2 * H), "기록");
  const w = harness();
  w.fact({ f: "prompt", text: "x" }, 1000);
  w.fact({ f: "run-start", id: "r1", cmd: "rm x" }, 2000);
  w.fact({ f: "notify", ntype: "permission_prompt", text: "Bash" }, 3000);
  assert.equal(w.scene.runs.r1.state, "wait");
  assert.equal(w.fact({ f: "quiet" }, 4000), "그대로", "입력 필요는 건드리지 않는다");
  w.fact({ f: "run-start", id: "r2", cmd: "ls", agent: "a1" }, 5000);
  w.fact({ f: "run-end", id: "r2", agent: "a1" }, 6000);
  assert.equal(w.scene.sess.status, "working");
  assert.equal(w.fact({ f: "quiet" }, 7000), "그대로", "승인된 명령은 끝날 때까지 wait 로 남는다");
  assert.equal(w.fact({ f: "quiet" }, 2000 + 2 * H), "기록");
  const l = harness();
  l.fact({ f: "prompt", text: "x" }, 1000);
  assert.equal(l.fact({ f: "quiet" }, 9000, 500), "그대로", "상태를 바꾸지 못하면 기록하지 않는다");
  assert.equal(l.scene.sess.status, "working");
});

test("판서(explain): 같은 작업에 같은 제목이면 바꾸고 제목이 다르면 쌓음, 평평한 계획·계획 없음은 대화에 쌓음", () => {
  const s = newScene();
  let t = 1000;
  const plan = (steps) => applyRes(s, evalPlan(s, { steps }, { t: t++ }).res);
  const ex = (input) => { const r = evalExplain(s, input, { t: t++ }); applyRes(s, r.res); return r.msg; };
  const one = (title, more = {}) => ({ title, parts: [{ head: "칸" }], ...more });
  assert.equal(ex(one("계획 없음")), "판서 1/1장 새로");
  assert.equal(explainKey(s), "");
  assert.equal(ex(one("계획 없음", { summary: "고침" })), "판서 1/1장 바꿈", "같은 제목");
  plan([{ id: "a", title: "평평", status: "doing" }]);
  assert.equal(ex(one("평평한 계획")), "판서 2/2장 새로", "하위 단계가 없는 계획은 대화에 쌓음");
  plan([{ id: "w1", title: "작업 하나", status: "doing" }, { id: "s1", title: "일", parent: "w1", status: "doing" }]);
  assert.equal(explainKey(s), "w1");
  assert.equal(ex(one("첫 작업")), "판서 3/3장 새로 · 작업 「작업 하나」");
  assert.equal(ex(one("둘째 결론")), "판서 4/4장 새로 · 작업 「작업 하나」", "아직 열린 작업에도 쌓임");
  assert.equal(ex(one("첫 작업", { summary: "고침" })), "판서 3/4장 바꿈 · 작업 「작업 하나」", "앞 장을 고쳐도 순서 그대로");
  plan([{ id: "s1", status: "done" }, { id: "w1", status: "done" }, { id: "w2", title: "작업 둘", status: "doing" }, { id: "s2", title: "일", parent: "w2", status: "doing" }]);
  assert.equal(ex(one("첫 작업")), "판서 5/5장 새로 · 작업 「작업 둘」", "제목이 같아도 다른 작업이면 새 장");
  const pages = Object.values(s.explains).sort((a, b) => a.ord - b.ord);
  assert.deepEqual(pages.map((p) => [p.key, p.top, p.page.title, p.page.summary]), [["", "", "계획 없음", "고침"], ["#2", "", "평평한 계획", undefined], ["w1", "w1", "첫 작업", "고침"], ["w1#4", "w1", "둘째 결론", undefined], ["w2", "w2", "첫 작업", undefined]]);
  assert.deepEqual(pagesOfTask(s, "w1").map((p) => p.key), ["w1", "w1#4"]);
  // 재생: 결과만 다시 적용해도 같은 장
  const re = newScene();
  for (const p of pages) applyRes(re, [{ k: "explain", v: p }]);
  assert.deepEqual(re.explains, s.explains);
});

test("판서(explain): 1.9.1 앞 기록의 장(top 없음)은 키에서 작업을 얻고, 다시 쓴 id 로 비켜 둔 장은 앞 작업의 장", () => {
  const s = newScene();
  let t = 1000;
  const plan = (steps) => applyRes(s, evalPlan(s, { steps }, { t: t++ }).res);
  plan([{ id: "w1", title: "하나", status: "doing" }, { id: "a", title: "일", parent: "w1", status: "doing" }]);
  plan([{ id: "a", status: "done" }, { id: "w1", status: "done" }]);
  plan([{ id: "w1", title: "하나 다시", status: "doing" }, { id: "a", title: "새 일", parent: "w1", status: "doing" }]);
  applyRes(s, [
    { k: "explain", v: { key: "w1@900", task: "옛", t: 900, ord: 1, page: { title: "옛 장", parts: [] } } },
    { k: "explain", v: { key: "w1", task: "하나 다시", t: 5000, ord: 2, page: { title: "새 장", parts: [] } } },
    { k: "explain", v: { key: "", task: "", t: 5000, ord: 3, page: { title: "대화", parts: [] } } },
  ]);
  assert.deepEqual(pagesOfTask(s, "w1").map((p) => p.key), ["w1"]);
  assert.deepEqual(pagesOfTask(s, "").map((p) => p.key), [""]);
  assert.equal(pageTaskTitle(s, s.explains["w1@900"]), "옛");
  assert.equal(pageTaskTitle(s, s.explains.w1), "하나 다시");
  assert.equal(pageTaskTitle(s, s.explains[""]), "");
  // 같은 제목이면 옛 기록의 장을 바꾼다(키 그대로)
  const r = evalExplain(s, { title: "새 장", parts: [{ head: "칸" }] }, { t: 6000 });
  assert.equal(r.msg, "판서 2/3장 바꿈 · 작업 「하나 다시」");
  assert.equal(r.res[0].v.key, "w1");
  assert.equal(r.res[0].v.top, "w1");
});

test("판서 알림(plan 결과): 판서 없이 끝난 작업, 열린 작업의 하위 단계 4개마다, 판서가 있으면 없음", () => {
  const s = newScene();
  let t = 100_000;
  const plan = (steps) => { const r = evalPlan(s, { steps }, { t }); applyRes(s, r.res); t += 60_000; return r.msg; };
  const ex = (title) => { applyRes(s, evalExplain(s, { title, parts: [{ head: "칸" }] }, { t: t - 1 }).res); }; // plan 바로 앞
  const sub = (id, parent, status) => ({ id, title: id, parent, status });
  const NO = /without a whiteboard page/, MORE = /sub-steps of task/;
  // 하위 단계가 있는 작업이 판서 없이 끝나면 한 번 알린다
  plan([{ id: "w1", title: "하나", status: "doing" }, sub("a1", "w1", "doing")]);
  let msg = plan([{ id: "a1", status: "done" }, { id: "w1", status: "done" }]);
  assert.match(msg, NO);
  assert.ok(msg.includes('task:"w1"'));
  assert.doesNotMatch(plan([{ id: "w1", note: "정리", status: "done" }]), NO, "한 번만");
  // 하위 단계만 다 끝나도 끝난 작업
  plan([{ id: "w2", title: "둘", status: "doing" }, sub("b1", "w2", "doing")]);
  assert.match(plan([{ id: "b1", status: "done" }]), NO);
  // 판서가 먼저 왔으면 알리지 않는다
  plan([{ id: "w3", title: "셋", status: "doing" }, sub("c1", "w3", "doing")]);
  ex("셋의 결론");
  assert.doesNotMatch(plan([{ id: "c1", status: "done" }, { id: "w3", status: "done" }]), NO);
  // 하위 단계가 없는 작업과 평평한 계획에는 알리지 않는다
  assert.doesNotMatch(plan([{ id: "w4", title: "넷", status: "done" }]), NO);
  // 열린 작업: 끝난 하위 단계 4개마다
  plan([{ id: "w5", title: "다섯", status: "doing" }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => sub(`d${i}`, "w5", i === 1 ? "doing" : "todo"))]);
  assert.doesNotMatch(plan([1, 2, 3].map((i) => ({ id: `d${i}`, status: "done" }))), MORE);
  assert.match(plan([{ id: "d4", status: "done" }]), /^.*4 sub-steps of task "다섯" \(w5\)/);
  assert.doesNotMatch(plan([1, 2, 3].map((i) => ({ id: `d${i + 4}`, status: "done" }))), MORE, "알린 뒤 3개");
  assert.match(plan([{ id: "d8", status: "done" }, { id: "d9", status: "doing" }]), MORE, "알린 뒤 4개째");
  // 판서가 오면 다시 센다(판서 앞뒤 10초 안에 끝난 단계는 그 판서가 다룬 것)
  plan([...[1, 2, 3, 4, 5].map((i) => sub(`e${i}`, "w5", "todo"))]);
  ex("다섯의 중간 결론");
  assert.doesNotMatch(plan([1, 2, 3, 4].map((i) => ({ id: `e${i}`, status: "done" }))), MORE, "판서 바로 뒤에 닫은 단계는 세지 않음");
  // 하위 에이전트가 도는 동안에는 알리지 않는다
  plan([{ id: "w6", title: "여섯", status: "doing" }, sub("f1", "w6", "doing")]);
  applyRes(s, [{ k: "tl", v: { type: "fact", seq: 1, t, step: null, f: "agent-start", agent: "ag1" } }]);
  assert.doesNotMatch(plan([{ id: "f1", status: "done" }, { id: "w6", status: "done" }]), NO);
});

test("판서 알림 세는 시점: 판서 10초 뒤부터 다시 4개, 둘째 장이 오면 그 뒤부터, 작업마다 따로, 끝난 작업에는 ②가 없음", () => {
  const s = newScene();
  let t = 100_000;
  const plan = (steps) => { const r = evalPlan(s, { steps }, { t }); applyRes(s, r.res); t += 60_000; return r.msg; };
  const ex = (title) => applyRes(s, evalExplain(s, { title, parts: [{ head: "칸" }] }, { t: t - 1 }).res); // 다음 plan 바로 앞
  const subs = (p, n, parent) => Array.from({ length: n }, (_, i) => ({ id: `${p}${i + 1}`, title: `${p}${i + 1}`, parent, status: "todo" }));
  const done = (...ids) => ids.map((id) => ({ id, status: "done" }));
  const MORE = /sub-steps of task/;
  plan([{ id: "w", title: "W", status: "doing" }, ...subs("a", 30, "w")]);
  plan(done("a1"));
  ex("첫 장");
  assert.doesNotMatch(plan(done("a2", "a3", "a4")), MORE, "판서 바로 뒤 10초 안");
  assert.doesNotMatch(plan(done("a5", "a6", "a7")), MORE, "판서 뒤 3개");
  let msg = plan(done("a8"));
  assert.match(msg, /^.*4 sub-steps of task "W" \(w\).*task:"w"/, "판서 뒤 4개, 작업 id 를 알림");
  plan(done("a9"));
  ex("둘째 장");
  plan(done("a10"));
  assert.doesNotMatch(plan(done("a11", "a12", "a13")), MORE, "둘째 장이 오면 그 뒤부터");
  assert.match(plan(done("a14")), MORE);
  // 다른 작업의 알림이 앞 작업의 알림 때를 지우지 않는다
  plan([{ id: "v", title: "V", status: "doing" }, ...subs("b", 9, "v")]);
  assert.match(plan(done("b1", "b2", "b3", "b4")), /task "V"/);
  assert.doesNotMatch(plan(done("a15")), MORE);
  // 장이 있는 작업을 하위 단계와 함께 닫으면 아무 알림도 없다
  msg = plan([...done("a16", "a17", "a18", "a19"), { id: "w", status: "done" }]);
  assert.doesNotMatch(msg, /whiteboard page/);
});

test("판서 알림: 작업마다 끝남 알림은 한 번, 끝난 작업의 id 를 다시 쓰면 앞 작업의 단계는 세지 않고 새로 알림", () => {
  const s = newScene();
  let t = 100_000;
  const plan = (steps) => { const r = evalPlan(s, { steps }, { t }); applyRes(s, r.res); t += 60_000; return r.msg; };
  const NO = /without a whiteboard page/, MORE = /sub-steps of task/;
  // 하위 단계를 하나씩 붙여 닫는 작업(대기·막힘 포함)에 한 번만 알린다
  plan([{ id: "w", title: "W", status: "doing" }, { id: "x0", title: "x0", parent: "w", status: "doing" }]);
  assert.match(plan([{ id: "x0", status: "done" }]), NO);
  for (let i = 1; i < 4; i++) {
    plan([{ id: `x${i}`, title: `x${i}`, parent: "w", status: "doing" }]);
    assert.doesNotMatch(plan([{ id: `x${i}`, status: "done" }]), NO, `x${i}`);
  }
  // 끝난 작업의 id 를 새 제목으로 다시 쓰면 앞 작업의 끝난 단계 4개(x0~x3)는 새 작업의 것이 아니다
  plan([{ id: "w", status: "done" }]);
  assert.doesNotMatch(plan([{ id: "w", title: "W 새로", status: "doing" }, { id: "y1", title: "y1", parent: "w", status: "doing" }]), MORE);
  assert.doesNotMatch(plan([{ id: "y1", note: "x" }]), MORE);
  assert.match(plan([{ id: "y1", status: "done" }]), NO, "새 작업에는 다시 알림");
});

test("판서(explain) 입력 검사: 틀린 필드는 버리고 긴 글은 자르며 알림, title·parts 가 없거나 크면 거부", () => {
  const s = newScene();
  const ex = (input) => evalExplain(s, input, { t: 1 });
  assert.equal(ex(null).msg, "입력이 객체가 아님");
  assert.equal(ex({ parts: [{ head: "a" }] }).msg, "title 이 필요함");
  assert.match(ex({ title: "x", parts: [{ lines: ["머리 없음"] }] }).msg, /^parts 가 1개 이상 필요함/);
  assert.match(ex({ title: "x", parts: [{ head: "a", lines: ["y".repeat(20000)] }] }).msg, /^입력은 8192바이트 이하/);
  const r = ex({
    title: "제목", sub: "부제",
    parts: [
      { id: "a", head: "문제", icon: "folder", lines: ["짧은 줄", { t: "강조", em: true, mark: "circle" }, { t: "틀린 표시", mark: "wave" }], note: "메모" },
      { id: "a", head: "id 겹침", flow: true, lines: [{ t: "흐름", shape: "diamond", via: "없음" }, { t: "모양", shape: "star" }] },
      { id: "c", head: "x".repeat(30), icon: "rocket", mark: "pick" },
      { head: "넷" }, { head: "다섯은 버림" },
    ],
    arrows: [{ from: "a", to: "p2", label: "왜?" }, { from: "a", to: "c" }, { from: "nope", to: "a" }],
    steps: ["하나", { t: "둘", by: "c" }, { t: "셋", by: "없는칸" }],
    memo: { head: "왜", lines: ["곁말"] }, like: { lines: [] }, summary: "정리",
  });
  const [put] = r.res, page = put.v.page;
  assert.equal(page.parts.length, 4);
  assert.deepEqual(page.parts.map((p) => p.id), ["a", "p2", "c", "p4"], "겹친 id 는 자리 번호로");
  assert.deepEqual(page.parts[0].lines, [{ t: "짧은 줄" }, { t: "강조", em: true, mark: "circle" }, { t: "틀린 표시" }]);
  assert.deepEqual(page.parts[1].lines, [{ t: "흐름", shape: "diamond", via: "없음" }, { t: "모양" }]);
  assert.equal(page.parts[2].head.length, EXPLAIN_LIMITS.head);
  assert.ok(page.parts[2].head.endsWith("…"));
  assert.equal(page.parts[2].icon, undefined);
  assert.equal(page.parts[2].mark, "pick");
  assert.deepEqual(page.arrows, [{ from: "a", to: "p2", label: "왜?" }], "이웃한 칸끼리만");
  assert.deepEqual(page.steps, [{ t: "하나" }, { t: "둘", by: "c" }, { t: "셋" }]);
  assert.deepEqual(page.memo, { lines: ["곁말"], head: "왜" });
  assert.equal(page.like, undefined);
  assert.match(r.msg, /잘림: parts\[2\]\.head/);
  assert.match(r.msg, /버림: .*parts\[4~\]/);
  // 그림 부품·단계는 건드리지 않는다
  assert.deepEqual(r.res.map((x) => x.k), ["explain"]);
});

test("판서(explain) 틀: layout·rows 를 받고, 틀이 못 쓰는 필드는 버리며, 조건이 안 맞으면 기본 틀", () => {
  const s = newScene();
  let t = 1000;
  const ex = (input) => { const r = evalExplain(s, input, { t: t++ }); applyRes(s, r.res); return { msg: r.msg, page: r.res.at(-1)?.v.page }; };
  // 비교형: 칸마다 rows 보다 많은 줄, 화살표·번호 단계·흐름·아이콘은 버린다
  let r = ex({ layout: "compare", title: "견줌", rows: ["속도", "위험"], parts: [{ id: "a", head: "색인", icon: "db", mark: "pick", lines: ["-70%", "작음", "넘침"] }, { id: "b", head: "캐시", flow: true, lines: ["-90%", "옛 값"] }], arrows: [{ from: "a", to: "b" }], steps: ["하나"] });
  assert.equal(r.page.layout, "compare");
  assert.deepEqual(r.page.rows, ["속도", "위험"]);
  assert.deepEqual(r.page.parts.map((p) => [p.id, p.lines.length, p.icon, p.flow, p.mark]), [["a", 2, undefined, undefined, "pick"], ["b", 2, undefined, undefined, undefined]]);
  assert.equal(r.page.arrows, undefined);
  assert.equal(r.page.steps, undefined);
  for (const d of ["parts[0].icon(compare 에서 안 씀)", "parts[0].lines[2~](rows 보다 많음)", "parts[1].flow(compare 에서 안 씀)", "arrows(compare 에서 안 씀)", "steps(compare 에서 안 씀)"]) assert.ok(r.msg.includes(d), `${d} 없음: ${r.msg}`);
  r = ex({ layout: "compare", title: "x", parts: [{ head: "A" }, { head: "B" }] });
  assert.equal(r.page.layout, undefined, "rows 가 없으면 기본 틀");
  assert.match(r.msg, /layout\(compare 는 rows 와 칸 둘 이상이 필요함\)/);
  // 전후형: 앞 두 칸만 쓰고 화살표 말은 그대로
  r = ex({ layout: "before-after", title: "x", parts: [{ id: "b", head: "전" }, { id: "a", head: "후" }, { head: "셋" }], arrows: [{ from: "b", to: "a", label: "고침" }] });
  assert.equal(r.page.layout, "before-after");
  assert.equal(r.page.parts.length, 2);
  assert.deepEqual(r.page.arrows, [{ from: "b", to: "a", label: "고침" }]);
  assert.match(r.msg, /parts\[2~\]\(before-after 는 칸 둘\)/);
  // 중심형: 화살표는 가운데(첫 칸)와 가지 사이만(떨어진 가지도 됨), 가지끼리는 버린다
  r = ex({ layout: "hub", title: "x", parts: [{ id: "c", head: "핵심" }, { id: "k1", head: "하나" }, { id: "k2", head: "둘" }, { id: "k3", head: "셋" }], arrows: [{ from: "c", to: "k3", label: "멀어도 됨" }, { from: "k1", to: "k2" }] });
  assert.equal(r.page.layout, "hub");
  assert.deepEqual(r.page.arrows.map((a) => a.to), ["k3"]);
  assert.match(r.msg, /arrows\[1\]\(가운데와 가지를 잇지 않음\)/);
  r = ex({ layout: "hub", title: "x", parts: [{ head: "A" }, { head: "B" }] });
  assert.equal(r.page.layout, undefined);
  assert.match(r.msg, /layout\(hub 는 칸 셋 이상이 필요함\)/);
  // 중심형: 가운데의 고른 표시·아이콘·흐름(줄의 모양 포함), 아래 가지의 아이콘, 같은 가지의 둘째 화살표는 버린다
  r = ex({ layout: "hub", title: "x", parts: [{ id: "c", head: "핵심", mark: "pick", icon: "db", flow: true, note: "메모", lines: [{ t: "a", shape: "diamond", via: "왜" }] }, { id: "k1", head: "하나" }, { id: "k2", head: "둘" }, { id: "k3", head: "셋", icon: "gear" }], arrows: [{ from: "c", to: "k1" }, { from: "k1", to: "c", label: "둘째" }] });
  assert.deepEqual([r.page.parts[0].mark, r.page.parts[0].icon, r.page.parts[0].flow, r.page.parts[0].note, r.page.parts[0].lines[0], r.page.parts[3].icon], [undefined, undefined, undefined, undefined, { t: "a" }, undefined]);
  assert.equal(r.page.arrows.length, 1);
  for (const d of ["parts[0].mark(hub 가운데에서 안 씀)", "parts[0].icon(hub 가운데에서 안 씀)", "parts[0].flow(hub 가운데에서 안 씀)", "parts[0].note(hub 가운데에서 안 씀)", "parts[3].icon(hub 아래 가지에서 안 씀)", "arrows[1](그 가지에 이미 화살표가 있음)"]) assert.ok(r.msg.includes(d), `${d} 없음: ${r.msg}`);
  // 전후형: 전에서 후로 가는 화살표 하나만
  r = ex({ layout: "before-after", title: "x", parts: [{ id: "b", head: "전" }, { id: "a", head: "후" }], arrows: [{ from: "a", to: "b", label: "거꾸로" }, { from: "b", to: "a", label: "하나", dash: true }, { from: "b", to: "a", label: "둘" }] });
  assert.deepEqual(r.page.arrows, [{ from: "b", to: "a", label: "하나", dash: true }]);
  assert.match(r.msg, /arrows\[0\]\(전에서 후로 가지 않음\).*arrows\[2\]\(화살표는 하나\)/);
  // 모르는 틀 이름은 버리고 기본 틀, rows 는 비교형·2×2 에서만
  r = ex({ layout: "grid", title: "x", rows: ["a"], parts: [{ head: "A" }] });
  assert.equal(r.page.layout, undefined);
  assert.equal(r.page.rows, undefined);
  assert.match(r.msg, /버림: layout, rows\(compare·matrix 에서만 씀\)/);
});

test("판서(explain) 시간 순서·2×2 틀(48): 시간선은 칸 6개까지, 2×2 는 칸 넷과 축 이름 둘", () => {
  const ex = (input) => { const s = newScene(); const r = evalExplain(s, input, { t: 1 }); return { msg: r.msg, page: r.res.find((x) => x.k === "explain")?.v.page }; };
  const six = Array.from({ length: 7 }, (_, i) => ({ id: `t${i}`, head: `${i + 1}일`, icon: "clock", flow: true, note: "메모", lines: [{ t: "일", shape: "box" }] }));
  let r = ex({ layout: "timeline", title: "x", parts: six, arrows: [{ from: "t0", to: "t1" }], steps: ["하나"] });
  assert.equal(r.page.layout, "timeline");
  assert.equal(r.page.parts.length, 6, "시간선은 칸 6개까지");
  assert.equal(r.page.parts[0].icon, undefined);
  assert.equal(r.page.parts[0].flow, undefined);
  assert.equal(r.page.parts[0].note, undefined);
  assert.deepEqual(r.page.parts[0].lines, [{ t: "일" }]);
  assert.equal(r.page.arrows, undefined);
  assert.equal(r.page.steps, undefined);
  assert.match(r.msg, /parts\[6~\], parts\.flow\(timeline 에서 안 씀\), parts\.icon\(timeline 에서 안 씀\), parts\.note\(timeline 에서 안 씀\), arrows\(timeline 에서 안 씀\)/);
  // 다른 틀은 칸 넷까지 그대로
  r = ex({ layout: "row", title: "x", parts: six });
  assert.equal(r.page.parts.length, 4);
  r = ex({ layout: "timeline", title: "x", parts: [{ head: "하나" }] });
  assert.equal(r.page.layout, undefined);
  assert.match(r.msg, /layout\(timeline 는 칸 둘 이상이 필요함\)/);

  const four = ["왼위", "오른위", "왼아래", "오른아래"].map((head) => ({ head, icon: "db" }));
  r = ex({ layout: "matrix", title: "x", rows: ["품", "효과", "셋째"], parts: four, arrows: [{ from: "p1", to: "p2" }] });
  assert.equal(r.page.layout, "matrix");
  assert.deepEqual(r.page.rows, ["품", "효과"]);
  assert.equal(r.page.parts[0].icon, "db", "2×2 칸은 아이콘을 그린다");
  assert.equal(r.page.arrows, undefined);
  assert.match(r.msg, /rows\[2~\]\(matrix 는 가로축·세로축 둘\)/);
  r = ex({ layout: "matrix", title: "x", parts: four });
  assert.equal(r.page.layout, "matrix");
  assert.equal(r.page.rows, undefined, "축 이름은 없어도 된다");
  r = ex({ layout: "matrix", title: "x", rows: ["a", "b"], parts: four.slice(0, 3) });
  assert.equal(r.page.layout, undefined);
  assert.equal(r.page.rows, undefined);
  assert.match(r.msg, /layout\(matrix 는 칸 넷이 필요함\)/);

  // 축 이름은 자리가 뜻이다: 가로축을 비우면 세로축 이름이 가로축으로 밀리지 않는다
  r = ex({ layout: "matrix", title: "x", rows: [null, "효과"], parts: four });
  assert.deepEqual(r.page.rows, ["", "효과"]);
  r = ex({ layout: "matrix", title: "x", rows: ["", ""], parts: four });
  assert.equal(r.page.rows, undefined);

  // 중심형은 아래 두 모서리, 2×2 는 오른쪽 칸 하나만 쓰므로 메모와 비유를 함께 두지 않는다
  r = ex({ layout: "hub", title: "x", parts: [{ head: "핵심" }, { head: "A" }, { head: "B" }], memo: { lines: ["왜"] }, like: { lines: ["비유"] } });
  assert.ok(r.page.memo && !r.page.like);
  assert.match(r.msg, /like\(hub 에서는 memo 와 함께 못 씀\)/);
  r = ex({ layout: "matrix", title: "x", parts: four, memo: { lines: ["왜"] }, like: { lines: ["비유"] }, summary: "정리" });
  assert.ok(r.page.memo && !r.page.like && r.page.summary);
  assert.match(r.msg, /like\(matrix 에서는 memo 와 함께 못 씀\)/);
});

test("판서(explain): 대화마다 장 한도", () => {
  const s = newScene();
  for (let i = 0; i < EXPLAIN_LIMITS.pages; i++) applyRes(s, [{ k: "explain", v: { key: `k${i}`, task: "", t: i, ord: i + 1, page: { title: "x", parts: [] } } }]);
  assert.match(evalExplain(s, { title: "넘침", parts: [{ head: "a" }] }, { t: 1 }).msg, /100장까지/);
});

test("판서(explain) 검토 고침: task 인자, 지운 작업, id 다시 쓴 작업, 칸 id 자리 번호, 짝 글자, 단계와 비유·정리", () => {
  const s = newScene();
  let t = 1000;
  const plan = (steps) => applyRes(s, evalPlan(s, { steps }, { t: t++ }).res);
  const ex = (input) => { const r = evalExplain(s, input, { t: t++ }); applyRes(s, r.res); return r; };
  plan([{ id: "w1", title: "하나", status: "doing" }, { id: "a", title: "일", parent: "w1", status: "doing" }]);
  // 같은 메시지에서 plan 이 다음 작업으로 옮긴 뒤 끝난 작업의 판서: task 로 그 작업에 붙인다
  plan([{ id: "a", status: "done" }, { id: "w1", status: "done" }, { id: "w2", title: "둘", status: "doing" }, { id: "b", title: "일", parent: "w2", status: "doing" }]);
  assert.equal(ex({ title: "하나의 결론", task: "w1", parts: [{ head: "칸" }] }).msg, "판서 1/1장 새로 · 작업 「하나」");
  assert.match(ex({ title: "x", task: "b", parts: [{ head: "칸" }] }).msg, /작업 「둘」 · 버림: task\(/, "하위 단계 id 는 버리고 지금 작업으로");
  // 마지막 작업이 지워지면 지금 단계의 작업으로(대화 한 장으로 가지 않음)
  plan([{ id: "w3", title: "셋", status: "doing" }, { id: "c", title: "일", parent: "w3", status: "doing" }]);
  plan([{ id: "w3", del: true }, { id: "c", del: true }, { id: "b", status: "doing" }]);
  assert.equal(explainKey(s), "w2");
  // 끝난 작업의 id 를 새 제목으로 다시 쓰면 옛 장은 비켜 두고 새 장
  plan([{ id: "b", status: "done" }, { id: "w2", status: "done" }, { id: "w1", title: "하나 다시", status: "doing" }, { id: "a", title: "새 일", parent: "w1", status: "doing" }]);
  const r = ex({ title: "새 하나", parts: [{ head: "칸" }] });
  assert.equal(r.msg, "판서 3/3장 새로 · 작업 「하나 다시」");
  const keys = Object.values(s.explains).sort((x, y) => x.ord - y.ord).map((p) => [p.key, pageTaskTitle(s, p), p.page.title]);
  assert.deepEqual(keys, [["w1", "하나", "하나의 결론"], ["w2", "둘", "x"], ["w1#3", "하나 다시", "새 하나"]]);
  assert.deepEqual(pagesOfTask(s, "w1").map((p) => p.key), ["w1#3"], "앞 작업의 장은 이 작업의 장이 아님");
  // 자리 번호는 다른 칸이 쓴 id 를 건너뛴다
  const ids = ex({ title: "id", parts: [{ id: "p2", head: "A" }, { head: "B" }, { head: "C" }] }).res.at(-1).v.page.parts.map((p) => p.id);
  assert.deepEqual(ids, ["p2", "p3", "p4"]);
  // 짝 글자(이모지)는 반으로 자르지 않는다
  const head = ex({ title: "😀".repeat(50), parts: [{ head: "칸" }] }).res.at(-1).v.page.title;
  assert.equal(Array.from(head).length, EXPLAIN_LIMITS.title);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(head), "외짝 글자가 남음");
  // 번호 단계와 비유·정리
  const one = ex({ title: "단계", parts: [{ head: "A" }], steps: ["1", "2", "3", "4", "5"], like: { lines: ["비유"] }, summary: "정리" });
  assert.equal(one.res.at(-1).v.page.like, undefined);
  assert.equal(one.res.at(-1).v.page.summary, undefined);
  assert.match(one.msg, /like\(steps 와 함께 못 씀\).*summary\(steps 5개부터 못 씀\)/);
  assert.equal(ex({ title: "단계 넷", parts: [{ head: "A" }], steps: ["1", "2", "3", "4"], summary: "정리" }).res.at(-1).v.page.summary, "정리");
});
