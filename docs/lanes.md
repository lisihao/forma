# Local lane applications

`draftLanes(request, generated?)` accepts an explicit, sentence-separated title, list of two to four lanes, list of one to six named objects, and optionally one lane capacity. For example:

```ts
const plan = draftLanes(
  '做一个图书流转台。分区为待整理、上架、借出。物件有山海经、史记、红楼梦。借出最多2件。',
)
// { title: '图书流转台', lanes: ['待整理', '上架', '借出'],
//   items: [{ name: '山海经', lane: 0 }, { name: '史记', lane: 0 },
//           { name: '红楼梦', lane: 0 }], limit: { lane: 2, max: 2 } }
const workspace = openScript(compileLanes(plan))
const first = workspace.state.layout.objects[0].id
workspace.apply(moveLane(plan, workspace, first, 2))
workspace.undo()
```

An optional model draft has exactly `{ title, lanes, names }`. The parser checks every raw value and its order against the explicit source lists. Unknown clauses, ambiguous counts, extra model fields or mismatches require clarification; an order mismatch is reported and rejected, not silently corrected. The draft does not execute code and labels are never interpolated into executable expressions. In the original explicit-list form, items start in lane zero. A caller may instead supply a validated `LanePlan` with any initial lane for each item; invalid indices, duplicate names, and an initial capacity violation are rejected.

An additional bounded Chinese form carries initial assignments explicitly:

```ts
draftLanes(
  '做一个木作流程台，分为待刻、打磨、入库。木尺和凿刀起初在待刻，油石起初在打磨；打磨最多放1件。',
)
// 木尺 and 凿刀 start in 待刻, 油石 starts in 打磨; 打磨 has capacity 1.
```

The equivalent `开始都在…区` and `不超过…件` forms are supported. An optional separate `物件有…` list must exactly match the assigned items. Duplicate names or assignments, unknown or ambiguous lane references, unfinished limits, unrecognized conditions and negations require clarification. Names containing an ambiguous `和` should be quoted, for example `「盐和糖」`; otherwise a standalone segmented `和` is interpreted as a list connector. Chinese word segmentation is a lexical convention, not proof of intent, so compound names without clear boundaries may need clarification. A one-character unquoted object on either side of `和` is rejected; use `、` or quote the full name. A suffix `区` is accepted only when it resolves to one declared lane.

`laneGeometry` returns rectangles in metres, with `(x, z)` at their centre and `w` and `d` as dimensions. X increases to the right; Z is front-to-back. `laneAt` assigns an object's centre to the half-open x intervals, so a centre on an internal boundary belongs to the lane on its right. Out-of-bounds and non-finite centres are errors. Every lane has enough canonical slots for all items. `moveLane` checks the workspace belongs to the plan, searches those slots for a nonoverlapping placement and returns a normal workspace change. The caller applies that change; normal workspace undo and redo apply.

The compiled scene displays the live count in the last lane. For an optional limit, a bounded local rule reads every instance's current world x position and denies an over-capacity move, including direct workspace moves. A separate rule denies overlaps and moving outside the room. Both are evaluated again when a change is applied, so a previously suggested slot that has since been occupied fails. Rules and counters are local, with no network or external effects. Since the underlying workspace permits forgetting installed rules, an application relying on the limit must preserve them; `moveLane` refuses if its required rules have been removed. The parser does not infer unstated groups, fuzzy language or extra constraints, and asks for clarification when it cannot verify them.
