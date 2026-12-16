import assert from "node:assert/strict";
import {test} from "node:test";
import {assemble, exposePectoralOrigin, findOccluders, indexEdges} from "../anatomy_svg/sdk/geometry.mjs";
import {panelOutlines} from "../anatomy_svg/sdk/outline.mjs";

test("joining two visible heads removes only their shared seam", () => {
  const edges = indexEdges([
    [0, 1, 0, 1, 0, 2, 2, [[0, 0], [10, 0]]],
    [1, 2, 0, 2, 0, 2, 2, [[10, 0], [20, 0]]],
    [3, 4, 1, 0, 0, 2, 2, [[0, 10], [10, 10]]],
    [4, 5, 2, 0, 0, 2, 2, [[10, 10], [20, 10]]],
    [0, 3, 1, 0, 1, 3, 2, [[0, 0], [0, 10]]],
    [1, 4, 2, 1, 1, 3, 2, [[10, 0], [10, 10]]],
    [2, 5, 0, 2, 1, 3, 2, [[20, 0], [20, 10]]],
  ]);
  const separate = assemble(edges, {base: [null, "long", "short"], overlays: []});
  const united = assemble(edges, {base: [null, "biceps", "biceps"], overlays: []});
  assert.equal(separate.base.length, 2);
  assert.deepEqual(united.base.map(([id, , box]) => [id, box]), [["biceps", [0, 0, 20, 10]]]);
  assert.ok(separate.base.every(([, path]) => path.endsWith("Z")));
  assert.equal(united.base[0][1].split("Z").length, 2);
});

test("depth layers keep permanent foreground structures and protect explicit targets", () => {
  const stacks = [
    ["view_left_cover", "left_target", "silhouette"],
    ["view_right_cover", "left_target", "silhouette"],
    ["left_target", "deeper_target", "silhouette"],
    ["silhouette", "left_target"],
  ];
  const coverage = new Map([
    ["left_target", ["view_left_cover"]],
    ["deeper_target", ["left_target"]],
  ]);
  assert.deepEqual([...findOccluders(stacks, new Set(["left_target", "deeper_target"]), coverage)],
    ["view_left_cover"]);
  assert.deepEqual([...findOccluders(stacks, new Set(["deeper_target"]), coverage)], ["left_target"]);
});

test("a pectoral-origin dissection keeps original depth and the anterior deltoid cover", () => {
  const abdominal = "pectoralis_major_abdominal_left";
  const oblique = "external_oblique_left";
  const deltoid = "deltoid_anterior_left";
  const stacks = [[oblique, abdominal], [deltoid, abdominal], [oblique, "pectoral_other", abdominal],
    ["external_oblique_right", abdominal], [deltoid, oblique, abdominal]];
  assert.deepEqual(exposePectoralOrigin(stacks, {yaw: 0, pitch: 0}),
    [[abdominal, oblique], ...stacks.slice(1)]);
  assert.deepEqual(stacks[0], [oblique, abdominal]);
  assert.equal(exposePectoralOrigin(stacks, {yaw: 180, pitch: 0}), stacks);
});

test("the silhouette closes enclosed mesh seams and keeps larger negative spaces", () => {
  const body = [[0, 0], [0, 100], [100, 100], [100, 0]];
  const ankleSlit = [[10, 10], [20, 10], [20, 40], [10, 40]];
  const spaceBetweenLimbs = [[40, 10], [70, 10], [70, 70], [40, 70]];
  const loops = [body, ankleSlit, spaceBetweenLimbs];
  assert.deepEqual(panelOutlines(loops, "silhouette", 0).map(({outline}) => outline.slice(0, -1)),
    [body, spaceBetweenLimbs]);
  assert.equal(panelOutlines(loops, "silhouette", 1).length, 2);
});
