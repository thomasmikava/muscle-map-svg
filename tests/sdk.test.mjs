import assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {test} from "node:test";
import {createView, decodeContours, parseView} from "../anatomy_svg/sdk/index.mjs";

const inProject = path => new URL("../" + path, import.meta.url);
const female = parseView(readFileSync(inProject("views/female-front.json"), "utf8"));
const male = parseView(readFileSync(inProject("views/male-front.json"), "utf8"));
const presets = JSON.parse(readFileSync(inProject("anatomy_svg/assets/view-presets.json"), "utf8"));

function layer(svg, id) {
  return svg.match(new RegExp('<g id="' + id + '"[^>]*>[\\s\\S]*?<path[^>]* d="([^"]+)"'))?.[1];
}

function frame(svg) {
  return svg.match(/viewBox="([^"]+)"/)[1];
}

test("one canonical view produces different colors without changing shape paths", () => {
  const pale = female.render({highlights: {chest: 0.3}});
  const vivid = female.render({highlights: {chest: {intensity: "primary", color: "#F34"}}});
  assert.notEqual(pale, vivid);
  assert.ok(vivid.includes('data-anatomy-id="chest_left" fill="#ff3344"'));
  assert.equal(layer(pale, "chest_left"), layer(vivid, "chest_left"));
  assert.ok(layer(vivid, "chest_left"));
  assert.ok(vivid.includes('id="anatomy-attribution"'));
  assert.ok(!vivid.includes('id="anatomy-view"'));
  assert.ok(vivid.includes("illustrative-female-template"));
});

test("united shapes follow parent highlights and expose heads when separated", () => {
  const highlights = {"chest.clavicular": "primary", "chest.sternocostal": "secondary"};
  assert.throws(() => female.render({highlights}), /Conflicting highlights in chest_left/);
  const united = female.render({highlights: {...highlights, chest: "stabilizer"}});
  assert.ok(layer(united, "chest_left"));
  assert.ok(!layer(united, "pectoralis_major_clavicular_left"));
  const separated = female.render({anatomy_grouping: {chest: "separated"}, highlights});
  assert.ok(layer(separated, "pectoralis_major_clavicular_left"));
  assert.ok(!layer(separated, "chest_left"));
  assert.ok(layer(separated, "pectoralis_major_sternocostal_right"));
});

test("sided overrides win for aliases and abdominal groups can be subdivided", () => {
  const svg = male.render({
    anatomy_grouping: {abs: "separated", "abs.upper": "separated"},
    highlights: {abs: 0, "abs.segment_01_left": 1},
  });
  assert.match(svg, /data-anatomy-id="rectus_abdominis_segment_01_left" fill="#ff6054"/);
  assert.match(svg, /data-anatomy-id="rectus_abdominis_segment_01_right" fill="#29495c"/);
  const sided = male.render({highlights: {biceps_left: "primary", biceps: "secondary"}});
  assert.match(sided, /data-anatomy-id="biceps_left" fill="#ff6054"/);
  assert.doesNotMatch(sided, /data-anatomy-id="biceps_right" fill="#ff6054"/);
});

test("deep highlights remove or ghost the correct foreground muscle", () => {
  const highlights = {brachialis_left: "primary"};
  const untouched = male.render({highlights, internal_muscles: "none"});
  const cutaway = male.render({highlights, internal_muscles: "cutaway"});
  const ghost = male.render({highlights, internal_muscles: {mode: "ghost", ghost_opacity: 0.25}});
  assert.ok(layer(untouched, "biceps_left"));
  assert.ok(!layer(cutaway, "biceps_left"));
  assert.ok(layer(cutaway, "brachialis_left"));
  assert.match(male.render({highlights}), /data-anatomy-id="biceps_left" fill="[^"]+" opacity="0.28" data-anatomy-layer="ghost"/);
  assert.equal(layer(untouched, "biceps_right"), layer(cutaway, "biceps_right"));
  assert.match(ghost, /data-anatomy-id="biceps_left" fill="[^"]+" opacity="0.25"/);
  assert.equal(layer(cutaway, "brachialis_left"), layer(ghost, "brachialis_left"));
  const several = male.render({highlights: {...highlights, pectoralis_minor_left: 1}});
  assert.ok(layer(several, "brachialis_left"));
  assert.ok(layer(several, "pectoralis_minor_left"));
});

test("posterior superior serratus can be revealed from the back", () => {
  for (const sex of ["female", "male"]) {
    const view = parseView(readFileSync(inProject("views/" + sex + "-back.json"), "utf8"));
    const config = {highlights: {serratus_posterior_superior: 1}};
    const surface = view.render({...config, internal_muscles: "none"});
    const ghost = view.render({...config, internal_muscles: "ghost"});
    const cutaway = view.render({...config, internal_muscles: "cutaway"});
    for (const side of ["left", "right"]) {
      const id = "serratus_posterior_superior_" + side;
      assert.ok(!layer(surface, id));
      assert.ok(layer(ghost, id));
      assert.equal(layer(cutaway, id), layer(ghost, id));
    }
    assert.match(ghost, /data-anatomy-id="trapezius_\w+"[^>]+data-anatomy-layer="ghost"/);
    assert.doesNotMatch(cutaway, /data-anatomy-layer="ghost"/);
  }
});

test("front highlights stay hidden behind the back with every depth mode", () => {
  const config = {highlights: {chest: 1, abs: 1, tibialis_anterior: 1, gluteus_maximus: 1},
    styling: {rounding: 0, gap_px: 0, inactive_fill: "hidden"}};
  for (const [sex, front] of [["female", female], ["male", male]]) {
    const back = parseView(readFileSync(inProject("views/" + sex + "-back.json"), "utf8"));
    const chestAndAbs = /data-muscle-id="(?:chest|rectus_abdominis|tibialis_anterior)_/;
    assert.match(front.render(config), chestAndAbs);
    for (const mode of ["none", "ghost", "cutaway"]) {
      const svg = back.render({...config, internal_muscles: mode});
      assert.doesNotMatch(svg, chestAndAbs);
      assert.ok(layer(svg, "gluteus_maximus_left"));
    }
  }
});

test("the trapezius portions follow superior-to-inferior order on both sides", () => {
  for (const sex of ["female", "male"]) {
    const data = JSON.parse(readFileSync(inProject("views/" + sex + "-back.json"), "utf8"));
    const bindings = data.about.mesh_bindings;
    const view = createView(data);
    const legacy = structuredClone(data);
    delete legacy.about.mesh_bindings;
    legacy.ids = legacy.ids.map(id => bindings[id] ?? id);
    const restored = createView(legacy);

    for (const side of ["left", "right"]) {
      const ids = ["upper", "middle", "lower"].map(part => "trapezius_" + part + "_" + side);
      const boxes = ids.map(id => {
        const owner = data.ids.indexOf(id);
        const faces = data.bounds.filter((box, face) => data.stacks[face][0] === owner);
        assert.ok(faces.length, id);
        return [Math.min(...faces.map(box => box[1])), Math.max(...faces.map(box => box[3]))];
      });
      assert.ok(boxes[0][0] < boxes[1][0] && boxes[1][0] < boxes[2][0]);
      assert.ok(boxes[0][1] < boxes[1][1] && boxes[1][1] < boxes[2][1]);

      const config = {highlights: Object.fromEntries(ids.map(id => [id, 1])),
        styling: {inactive_fill: "hidden"}};
      const final = view.render(config);
      const imported = restored.render(config);
      for (const id of ids) {
        assert.ok(layer(final, id));
        assert.equal(layer(imported, id), layer(final, id));
      }
    }
  }
});

test("framing and optimization preserve the rendered aspect ratio", () => {
  const active = {highlights: {brachialis_left: 1}, camera: {auto_frame: true, framing: "arm_left"}};
  const crop = male.render(active);
  assert.notEqual(frame(crop), frame(male.render()));
  assert.equal(frame(male.render({camera: {auto_frame: true}})), frame(male.render()));
  assert.equal(frame(crop), frame(male.render({...active, styling: {optimize: false}})));
  assert.ok(crop.length < male.render().length / 2);
});

test("the complete preset bundle has a shared catalog and deterministic exports", () => {
  const files = readdirSync(inProject("views/")).filter(file => file.endsWith(".json"));
  assert.equal(files.length, 2 * presets.length);
  assert.deepEqual(female.ids, male.ids);
  for (const file of files) {
    const text = readFileSync(inProject("views/" + file), "utf8");
    const view = parseView(text);
    assert.equal(view.about.sex, file.split("-")[0]);
    assert.ok(text.length < 2_000_000, file);
    const result = view.render();
    assert.equal(result, view.render());
    assert.ok(result.includes('id="silhouette"'));
    const ids = Array.from(result.matchAll(/ id="([^"]+)"/g), match => match[1]);
    assert.equal(ids.length, new Set(ids).size);
  }
});

test("isolation fits the chosen anatomy and omits other regions", () => {
  const options = {highlights: {chest: 1}};
  assert.ok(female.supportsIsolation);
  const upper = female.render({...options, camera: {isolate: "auto"}});
  const torso = female.render({...options, camera: {isolate: "auto", hide_regions: ["head", "arms"]}});
  const lower = female.render({highlights: {gluteus_maximus: 1}, camera: {isolate: "auto"}});
  assert.match(upper, /data-anatomy-regions="head torso arm_left arm_right"/);
  assert.match(torso, /data-anatomy-regions="torso"/);
  assert.ok(layer(torso, "chest_left"));
  assert.ok(!layer(torso, "biceps_left"));
  assert.match(lower, /data-anatomy-regions="hips leg_left leg_right foot_left foot_right"/);
  assert.ok(!layer(lower, "chest_left"));
  assert.ok(Number(frame(torso).split(" ")[3]) < Number(frame(upper).split(" ")[3]));
  assert.ok(Number(frame(upper).split(" ")[3]) < Number(frame(female.render(options)).split(" ")[3]));
});

test("matching limb highlights show one side unless both are requested", () => {
  const camera = {isolate: "auto"};
  const config = {camera, highlights: {biceps: .8, biceps_left: .8}};
  const match = male.render(config);
  assert.match(match, /data-anatomy-regions="arm_left"/);
  assert.ok(layer(match, "biceps_left"));
  assert.ok(!layer(match, "biceps_right"));
  const different = male.render({...config, highlights: {biceps: .8, biceps_right: .6}});
  const differentColor = male.render({...config, highlights: {biceps: .8, biceps_right: {intensity: .8, color: "#fff"}}});
  const both = male.render({...config, camera: {...camera, single_symmetric_limb: false}});
  for (const svg of [different, differentColor, both]) {
    assert.match(svg, /data-anatomy-regions="arm_left arm_right"/);
    assert.ok(layer(svg, "biceps_right"));
  }
  const leg = male.render({camera, highlights: {rectus_femoris: 1}});
  assert.match(leg, /data-anatomy-regions="leg_left foot_left"/);
  assert.ok(layer(leg, "rectus_femoris_left"));
  assert.ok(!layer(leg, "rectus_femoris_right"));
});

test("a limb can be isolated independently of the opposite limb at side angles", () => {
  const rightSide = parseView(readFileSync(inProject("views/male-right_side.json"), "utf8"));
  const highlights = {biceps: 1};
  const nearer = rightSide.render({highlights, camera: {isolate: "auto"}});
  const farther = rightSide.render({highlights, camera: {isolate: "arm_left"}});
  assert.match(nearer, /data-anatomy-regions="arm_right"/);
  assert.match(farther, /data-anatomy-regions="arm_left"/);
  assert.ok(layer(farther, "biceps_left"));
  assert.ok(!layer(farther, "biceps_right"));
  const foot = rightSide.render({camera: {isolate: "foot_right"}});
  assert.match(foot, /data-anatomy-regions="foot_right"/);
  assert.ok(Number(frame(foot).split(" ")[3]) < Number(frame(farther).split(" ")[3]));
  assert.throws(() => rightSide.render({camera: {hide_regions: ["unknown"]}}), /hide_regions/);
});

test("invalid configurations and exported illustrations are rejected", () => {
  assert.throws(() => male.render({highlights: {missing: 0.5}}), /Unknown anatomy ID/);
  assert.throws(() => male.render({highlight: {biceps: 1}}), /Unknown configuration field/);
  assert.throws(() => male.render({highlights: {biceps: -0.1}}), /Intensity/);
  assert.throws(() => male.render({styling: {silhouette_fill: "red"}}), /hex color/);
  assert.throws(() => parseView(male.render()), /Expected anatomy JSON/);
});

test("the compiler data retains grid precision, while the SDK chooses path rounding", () => {
  const data = JSON.parse(readFileSync(inProject("views/female-front.json"), "utf8"));
  assert.equal(data.precision.samples_per_unit, 2);
  assert.equal(data.precision.contour_simplification, "collinear-only");
  assert.ok(data.precision.metres_per_sample > 0);
  assert.equal(data.kind, "anatomy-view");
  const raw = decodeContours(data, {grid: true});
  const display = decodeContours(data);
  assert.deepEqual(raw.map(edge => edge[7].map(point => point.map(value => value / 2))),
    display.map(edge => edge[7]));
  assert.ok(raw.every(edge => edge[7].every(point => point.every(Number.isInteger))));
  const view = createView(data);
  const precise = view.render({styling: {rounding: 0, path_precision: 4}});
  const rounded = view.render({styling: {rounding: 1, path_precision: 2}});
  assert.match(layer(precise, "chest_left"), /l/);
  assert.doesNotMatch(layer(precise, "chest_left"), /c/);
  assert.match(layer(rounded, "chest_left"), /c/);
  assert.throws(() => view.render({styling: {path_precision: 1.5}}), /integer/);
  const plate = view.render({highlights: {abs: 1}});
  const rawDepth = view.render({highlights: {abs: 1}, styling: {expose_rectus: false}});
  assert.notEqual(layer(plate, "rectus_abdominis_left"), layer(rawDepth, "rectus_abdominis_left"));
});

test("the shared pectoral portions use the full source surfaces with explicit provenance", () => {
  assert.equal(male.about.pectoral_reference.status, "native-source-surfaces");
  assert.equal(female.about.pectoral_reference.status, "illustrative-female-fit");
  assert.equal(male.about.pectoral_reference.triangles.pectoralis_major_abdominal_left, 1508);
  assert.equal(male.about.pectoral_reference.triangles.pectoralis_major_sternocostal_left, 3222);
  const config = {anatomy_grouping: {chest: "separated"},
    highlights: {"chest.abdominal": 1, deltoid_anterior: 1}};
  const raw = female.render(config);
  const exposed = female.render({...config, styling: {expose_pectoral_origin: true}});
  assert.notEqual(layer(raw, "pectoralis_major_abdominal_left"),
    layer(exposed, "pectoralis_major_abdominal_left"));
  assert.equal(layer(raw, "deltoid_anterior_left"), layer(exposed, "deltoid_anterior_left"));
});

test("each figure has all sixteen horizontal angles and uses the revised hand pose", () => {
  const files = readdirSync(inProject("views/")).filter(name => name.endsWith(".json"));
  for (const [sex,status] of [["female","illustrative-female-fit"],["male","registered-skin-surface"]]) {
    const views = files.filter(file => file.startsWith(sex + "-")).map(file =>
      JSON.parse(readFileSync(inProject("views/" + file), "utf8")));
    assert.deepEqual(views.filter(view => !view.about.cutaway).map(view => view.about.yaw).sort((a,b)=>a-b),
      Array.from({length:16}, (_,i) => i * 22.5));
    for (const view of views) {
      assert.equal(view.about.hand_reference.source_mesh, "FJ2810");
      assert.equal(view.about.hand_reference.pose, "relaxed-finger-cascade");
      assert.equal(view.about.hand_reference.status, status);
    }
  }
});

test("each added training region can be shown individually in its regional cutaway", () => {
  const definitions = JSON.parse(readFileSync(inProject("anatomy_svg/assets/training-regions.json"), "utf8"));
  assert.equal(definitions.length, 38);
  for (const sex of ["female", "male"]) {
    const surface = parseView(readFileSync(inProject(`views/${sex}-front.json`), "utf8"));
    const plates = new Map(presets.filter(preset => preset.cutaway).map(({id}) => {
      const view = parseView(readFileSync(inProject(`views/${sex}-${id}.json`), "utf8"));
      assert.equal(view.about.cutaway, id);
      return [id, view];
    }));
    for (const row of definitions) {
      assert.ok(surface.ids.includes(row.id), row.id);
      for (const side of Object.keys(row.source)) {
        const id = side === "midline" ? row.id : row.id + "_" + side;
        const svg = plates.get(row.plate).render({highlights: {[id]: 1},
          internal_muscles: "cutaway", styling: {inactive_fill: "hidden"}});
        assert.ok(layer(svg, id), sex + " " + id);
      }
    }
    const pelvic = surface.render({highlights: {puborectalis: 1}, internal_muscles: "cutaway"});
    assert.doesNotMatch(pelvic, /data-muscle-id="puborectalis_(left|right)"/);
  }
});
