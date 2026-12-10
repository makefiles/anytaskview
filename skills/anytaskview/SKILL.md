---
name: anytaskview
description: Detailed guide for drawing your work on the anytaskview live progress board (plan, draw, note, explain, ids tools). Use when you start a multi-step task and want to plan or draw it well, when the user asks how to open or use the board, or when you are unsure what to draw.
---

# anytaskview board guide

The user follows your work on a local browser board. The MCP server instructions hold the rules; this guide adds patterns and examples. Write labels, titles and notes in the user's language.

## Sending

Board calls ride along with your work: put them first in the same message as your next Read, Bash, Edit or other tool calls. A message holding only board calls is a whole extra turn in which the full context is read again. After the last tool result, answer directly; a step still `doing` is closed by your next tool calls. The one exception is a `note` kind `wait` (approval) or `blocked` (stuck) right before you stop to ask the user, when no tool call is left to carry it. A step with a `wait` note stays waiting until the user answers; do not mark it `done` yourself.

## What goes where

- **plan**: tasks and their steps. Each request or work unit is a top-level step (the task); its work (investigate, design, implement, verify) goes in sub-steps with `parent` set to the task. Add tasks you already know will follow (for example the remaining items of a handoff) as `todo` top-level steps. One call with all steps after you form a plan; later calls send only changed statuses. Set the old step `done` and the new one `doing` in the same call, and mark a task `done` with its last step. The board shows each finished task as one line, the current task as a card with its steps, and the next tasks below it.
- **draw**: the structure of the *problem* (features, suspects, call paths, data flow, decisions). Not folder layouts, not every file you touch: hooks already post edits, commands and subagents.
- **explain**: one whiteboard page (판서) with the gist of a conclusion, sent each time the work reaches one or the user asks for it. Pages stack. See "Explain (판서)" below.
- **note**: one timeline line for a reason (`why`), a decision (`decision`), being stuck (`blocked`) or waiting for approval (`wait`). `on` attaches it to a step or part.
- **ids**: only when you lost track of ids, for example after compaction.
- **project**: work spanning several conversations. A `[anytaskview 프로젝트]` line at session start lists candidates; join one with `{action:"join", id}` when the user's work matches. Create one (`{action:"create", name, purpose}`) only when the user starts work meant to span conversations. The user's own choice (drag on the board, their resume phrase) wins; a refusal is not an error to retry.

## Projects

The board shows a project's conversations side by side (status, current step, the latest open `wait` or `blocked` note) from each conversation's own plan and notes, so keep your plan current and say in a `wait` or `blocked` note what you are waiting for. There is no separate project board and no `project` argument on plan, draw or note.

## Choosing the form

Pick the form that fits each part of the problem and mix two or three in a view. Keep parts whose status you will update as boxes: Mermaid has no live status per element (the part itself takes a `status`).

| Content | Form |
|---|---|
| Parts, suspects, options you will mark done or fail | `box` + `edge` (`shape`, `icon`) |
| Comparison, options with trade-offs, test results, numbers | `table` (`cols`, `rows`) |
| Who calls whom, in order | `mermaid` sequenceDiagram |
| States and transitions | `mermaid` stateDiagram-v2 |
| Schedule | `mermaid` gantt |
| History, releases | `mermaid` timeline |
| Share of a whole | `mermaid` pie |
| Values across items or over time | `mermaid` xychart-beta (bar, line) |
| Brainstorm, outline of ideas | `mermaid` mindmap |
| Data model, classes | `mermaid` erDiagram, classDiagram |
| Document outline, checklist | `list` + `item` |

- `shape`: `rect` (default), `round` (screen, step), `circle` (start, end, event), `diamond` (decision), `hexagon` (preparation), `cylinder` (database, store), `doc` (document, file).
- `icon`: server, db, file, folder, user, users, cloud, code, terminal, bug, test, lock, key, gear, phone, monitor, chart, mail, clock, search, warn, net, pkg, branch, link. Use one only when it tells the kind of thing at a glance.
- `table`: up to 8 columns and 40 rows, 120 characters a cell. Resending `rows` replaces them all, so keep tables short and update them at milestones, not every step.
- `mermaid`: one diagram per part, small (about 12 nodes or messages). Diagrams render offline in strict mode; links are removed. A syntax error shows on the board instead of the diagram.

## Patterns

- Bug hunt: inside the task group, one `group` per area, one `box` per suspect with `ref` (path:line) and a `note` with the evidence; set the confirmed cause `done`, ruled-out ones `fail`. Add a `table` of what you reproduced (case, expected, actual).
- Change across files: boxes for the call path in order, `edge` between them; mark the box you are editing `doing`. A `diamond` box for the branch that decides the behaviour.
- Document or report: a `list` with one `item` per section; nested items for sub-sections; status per section.
- Decision with options: a `table` with one row per option and its trade-offs, `status` `wait` while the user decides, the recommended one in `note`; after the answer, `note` the decision.
- Flow the user must read as a whole (calls in order, a state machine, a schedule): one `mermaid` part next to the boxes.

Keep each group small: about 8 boxes, short tables and diagrams.

The user wants to see the whole work at a glance, not a new picture per task. Draw each task inside one `group` titled with the task; inside it you have three more levels (for example an area group, a list in it, the list's items). In a long conversation each new task (a new set of plan steps) in the same work adds its own `group` to the existing drawing, sent with that plan, and may link it to earlier parts with edges; routine steps such as commit and push need none. Give a finished task's parts their final status (the group folds once nothing in it is doing, blocked or wait) in the message with your last tool calls for that task, not in a board-only message. The board folds a finished group into one box (the user clicks it to unfold), so the drawing stays readable as it grows. Use `clear` only when the subject changes completely (another project or problem); `del` parts that turned out wrong. If the drawing is still from before the task's steps, the board marks it as an earlier task's drawing and the next plan result says so once.

## Explain (판서)

A 판서 is the lecture-style summary of one conclusion: what the user should remember after reading it once. Send it each time the work reaches a conclusion (findings, the option chosen, a stage or the work finished), also while a long task goes on, and when the user asks for 판서. Put it with your other tool calls and before any plan call in the same message (alone, right before your answer, if nothing else is left to call). Routine steps (commit, push, a rebuild) and answers given without tools need none. Like other board calls it is skipped while no board tab is open. Pages stack in order and the user turns them with ◀ ▶: within one task (a top-level plan step with sub-steps; with no plan or a flat plan, the conversation) a call with the same title replaces that page, so resend it whole, and another title adds a page. The plan result says so once when all steps of a task are done without a page, and again after every four finished sub-steps of an open task without a new one. The page goes to the plan's current task: when the same message's plan call already moved to the next task, set `task` to the finished task's id. You send words only; the board picks positions, marker colors, hand lettering and icons' look.

Before writing it, decide in this order (taken from visual-explainer-skill's analysis step):

1. The one core idea. It becomes `title` (a question works well) and, if needed, `sub`.
2. Two to four parts that carry it (a timeline takes up to six). Each is a `head` of a word or two and up to five short lines (about 20 characters, so they stay large).
3. The layout, from what the conclusion is, not by habit (a page of 3-4 parts and a summary every time is the failure to avoid):
   - `row` (default) for a cause or a sequence across parts: `arrows` between neighbouring parts with a one-word `label`; actors and ordered actions → parts for the actors and `steps` with `by` set to the acting part's id; a decision inside one part → `flow:true` with `shape` box, diamond or bubble and `via` on the arrow into a line.
   - `compare` when options were weighed: parts are the options, `rows` names the criteria, and each part's `lines` give its value for each row in order, a word or a short phrase each so the table stays large; `mark:"pick"` on the chosen one. No arrows, steps, flow or icons.
   - `before-after` when the point is what changed: two parts (before, after); one arrow from the before part to the after part, whose `label` says what was changed.
   - `hub` for one idea and its aspects: the first part is the core, drawn as an ellipse with its head and one or two short lines only (no pick, icon, flow or note), and two or three more sit around it (a third one goes under the core, without its icon); one arrow at most between the core and each aspect. The core sits in the middle of the board; `memo` (or `like`) goes in the bottom-left corner and `summary` in the bottom-right (under the core when there are only two aspects), so `memo` and `like` do not go together here.
   - `timeline` for events in time order: two to six parts on a line, alternating above and below; each `head` is a date or a stage and one or two short lines say what happened. No arrows, steps, flow, icons or notes.
   - `matrix` for a 2×2 sort: exactly four parts, in the order top-left, top-right, bottom-left, bottom-right; `rows` gives the horizontal then the vertical axis name, each read from low to high (left to right, bottom to top), so the top-right quadrant is high on both (`""` leaves an axis unnamed). `summary` and then `memo` or `like` (not both) stack in a column on the right. No arrows, steps or flow.
4. One analogy if it helps (`like`), one side remark that answers "why?" (`memo`), and the one-line takeaway (`summary`). With `steps` there is no room for `like`, and `summary` fits only with up to four steps.
5. Emphasis last, and little of it: `em` for accent-colour text, `mark` underline, circle, highlight or box on the one or two lines that matter.

`icon` takes the draw icon names plus check, cross, bulb and chat. Avoid special symbols such as arrows or triangles inside text; write words. Parts without `id` get `p1`, `p2`, … by position (skipping ids other parts use).

```json
explain: {"title":"쿠폰이 두 번 깎인다?","sub":"합계가 바뀔 때마다 할인을 다시 적용하던 길",
  "parts":[{"id":"p","head":"문제","icon":"monitor","lines":["쿠폰 1장에",{"t":"2,000원 할인","em":true}],"note":"기대는 1,000원"},
    {"id":"c","head":"원인","flow":true,"lines":[{"t":"합계가 바뀜","shape":"bubble"},{"t":"이미 적용됐나?","shape":"diamond"},{"t":"다시 할인","via":"안 봄","mark":"circle"}]},
    {"id":"s","head":"해결","icon":"check","lines":["할인은 서버 값만",{"t":"화면은 다시 안 셈","mark":"underline"}]}],
  "arrows":[{"from":"p","to":"c","label":"왜?"},{"from":"c","to":"s","label":"그래서"}],
  "memo":{"head":"왜 서버 값만?","lines":["화면과 서버가 따로 세면 어긋날 수 있음"]},
  "summary":"할인 계산은 서버 한 곳에서만 하고, 화면은 그 값을 보여 주기만 한다"}
```

Options: `{"layout":"compare","title":"캐시냐 색인이냐","rows":["응답","위험"],"parts":[{"head":"색인 추가","mark":"pick","lines":["-70%","쓰기 조금 느림"]},{"head":"캐시","lines":["-90%",{"t":"옛 값","em":true}]}],"like":{"lines":["자주 찾는 책에 책갈피를 꽂는 셈"]},"summary":"위험이 작은 색인부터 넣는다"}`. What changed: `{"layout":"before-after","title":"폭이 돌아온다","parts":[{"id":"b","head":"고치기 전","lines":["넓혀도 360px"]},{"id":"a","head":"고친 뒤","lines":["500px 로 돌아옴"]}],"arrows":[{"from":"b","to":"a","label":"값 분리"}]}`. One idea: `{"layout":"hub","title":"판서란?","parts":[{"head":"판서","lines":["결론마다 한 장"]},{"head":"언제"},{"head":"무엇"},{"head":"어떻게"}]}`. In time order: `{"layout":"timeline","title":"이틀 동안","parts":[{"head":"12-08 17:00","lines":["링크 오류"]},{"head":"12-08 18:30","lines":["경로 고침"]},{"head":"12-09 02:00","lines":["야간 빌드 성공"]}]}`. Sorting into four: `{"layout":"matrix","title":"고칠 것 고르기","rows":["드는 품","효과"],"parts":[{"head":"바로 하기"},{"head":"계획해서"},{"head":"나중에"},{"head":"하지 않기"}]}`. Actors in order: parts LLM, 서버, 화면 and `"steps":[{"t":"결론이 나면 explain 을 부름","by":"p1"},{"t":"결론마다 한 장씩 쌓음","by":"p2"}]`.

## Example

One message: plan, draw and the first Read of the work.

```json
plan: {"steps":[{"id":"w1","title":"빈 줄 멈춤 고치기","status":"doing"},{"id":"s1","title":"원인 찾기","parent":"w1","status":"doing"},
  {"id":"s2","title":"고치기","parent":"w1"},{"id":"s3","title":"검증","parent":"w1"},{"id":"w2","title":"README 갱신"}]}
draw: {"ops":[{"id":"t1","kind":"group","label":"빈 줄 멈춤 고치기"},{"id":"g","kind":"group","in":"t1","label":"의심 지점"},
  {"id":"a","kind":"box","in":"g","label":"파서 경계값","ref":"src/parse.c:120","status":"doing","icon":"code"},
  {"id":"b","kind":"box","in":"g","label":"버퍼 길이","ref":"src/buf.c:40"},
  {"id":"t","kind":"table","in":"t1","label":"재현","cols":["입력","기대","실제"],"rows":[["빈 줄","무시","멈춤"],["한 줄","읽음","읽음"]]},
  {"id":"q","kind":"mermaid","in":"t1","label":"호출 순서","src":"sequenceDiagram\n  읽기->>파서: 줄\n  파서->>버퍼: 복사\n  버퍼-->>파서: 넘침"}]}
Read: {"file_path":"src/parse.c"}
```

A later message: the note and the step change ride with the first edit of the next step.

```json
note: {"text":"빈 줄에서만 재현됨","kind":"why","on":"a"}
plan: {"steps":[{"id":"s1","status":"done"},{"id":"s2","status":"doing"}]}
Edit: {"file_path":"src/parse.c", …}
```

## Opening the board

The board runs at `http://127.0.0.1:4871/` and starts automatically with the first session. When the user asks you to open the board, run `"<plugin folder>/scripts/atv" board --open` yourself: it starts the board server if it is down and opens this PC's default browser through a private redirect file, so the key never appears in the output. After that the user can open `http://127.0.0.1:4871/` in that browser. If it says there is no browser opener (a remote shell), tell the user to run `"<plugin folder>/scripts/atv" board --url` in their own terminal and open the printed address; never run `--url` yourself or print the address. After a plugin update, if a tool result says the board server is a different version, tell the user to run `<plugin folder>/scripts/atv board --stop`; the next tool call starts the new version.

The plugin folder is `${CLAUDE_PLUGIN_ROOT}` in Claude Code (two folders above this skill's base directory if the variable is not filled in). In Codex it is `~/.codex/plugins/cache/anytaskview/anytaskview/local/`, so run `"$HOME/.codex/plugins/cache/anytaskview/anytaskview/local/scripts/atv" board --open`.
