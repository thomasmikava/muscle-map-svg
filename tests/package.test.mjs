import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {test} from "node:test";
import {build} from "esbuild";
import {createView, loadView, loadViewData, viewNames} from "muscle-map-svg";
import {getView} from "muscle-map-svg/views/male-front";

const require = createRequire(import.meta.url);
const view = getView();
const nodes = node => [node, ...(Array.isArray(node.children) ? node.children.flatMap(nodes) : [])];
function overlays(config) {
  return nodes(view.drawing(config)).filter(node => node.attrs["data-anatomy-layer"] === "ghost")
    .map(node => [node.attrs["data-anatomy-id"], Number(node.attrs.opacity)]);
}

test("the CommonJS entry loads no projection until requested", async () => {
  const sdk = require("muscle-map-svg");
  const json = require.resolve("muscle-map-svg/views/female-front.json");
  assert.equal(require.cache[json], undefined);
  const result = await sdk.loadView("female-front");
  assert.ok(require.cache[json]);
  assert.equal(result.render(), (await loadView("female-front")).render());
  assert.equal(result.render(), require("muscle-map-svg/views/female-front").getView().render());
  assert.equal(result.render(), require("muscle-map-svg/core").createView(require(json)).render());
  assert.deepEqual(sdk.viewNames, viewNames);
});

test("all 42 lazy loaders expose the named projection and copies are independent", async () => {
  assert.equal(viewNames.length, 42);
  for (const name of viewNames) {
    const data = await loadViewData(name);
    assert.equal(data.about.sex, name.split("-")[0]);
    assert.equal(data.about.cutaway ?? null, require("muscle-map-svg/views/" + name + ".json").about.cutaway ?? null);
    assert.equal(data.taxonomy.leaves.length, 298);
  }
  const snapshot = await loadViewData("male-front");
  snapshot.ids[1] = "changed";
  assert.equal((await loadViewData("male-front")).ids[1], "silhouette");
  assert.equal(createView(await loadViewData("male-front")).render(), view.render());
  assert.ok(view.ids.includes("biceps"));
  assert.ok(view.groups.includes("biceps_left"));
  assert.ok(view.leaves.some(item => item.id === "biceps_brachii_long_left"));
  assert.deepEqual(view.catalog.selectors.biceps, ["biceps_left", "biceps_right"]);
  await assert.rejects(loadView("toString"), RangeError);
  await assert.rejects(loadViewData("unknown"), RangeError);
});

test("drawable IDs represent every depth in a projection, excluding the silhouette and absent muscles", async () => {
  for (const name of ["male-front", "female-hip_adductors", "male-right_side"]) {
    const data = await loadViewData(name);
    const {drawableIds} = await loadView(name);
    const expected = new Set(data.stacks.flat().filter(i => i > 1).map(i => data.ids[i]));
    assert.ok(Object.isFrozen(drawableIds));
    assert.deepEqual(drawableIds, [...expected].sort());
    assert.ok(drawableIds.length > 0 && drawableIds.length < data.taxonomy.leaves.length);
  }
  assert.ok(view.drawableIds.includes("brachialis_left"));
});

test("browser build keeps projection data out of the main entry and emits one chunk per view", async () => {
  const output = await build({
    stdin: {contents: 'export {loadView} from "muscle-map-svg"', resolveDir: process.cwd()},
    write: false, bundle: true, splitting: true, platform: "browser", format: "esm", metafile: true,
    outdir: "build/browser",
  });
  const chunks = Object.values(output.metafile.outputs);
  const entries = chunks.filter(chunk => chunk.entryPoint?.endsWith("<stdin>"));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].imports.filter(i => i.kind === "dynamic-import").length, viewNames.length);
  const withData = chunks.filter(chunk => Object.keys(chunk.inputs).some(file => file.endsWith(".json")));
  assert.equal(withData.length, viewNames.length);
  assert.ok(!withData.includes(entries[0]));
});

test("drawing returns local references, unique instance IDs and React attributes without HTML", () => {
  const raw = nodes(view.drawing());
  const again = new Set(nodes(view.drawing()).map(({attrs}) => attrs.id));
  assert.ok(raw.some(({attrs}) => attrs["fill-rule"] === "evenodd"));
  assert.ok(raw.every(({attrs}) => !attrs.id || !again.has(attrs.id)));
  const drawing = view.drawing({highlights: {brachialis_left: 1}}, {react: true, prefix: "demo-"});
  const elements = nodes(drawing);
  assert.equal(drawing.name, "svg");
  assert.ok(elements.some(({attrs}) => attrs.fillRule === "evenodd"));
  assert.ok(elements.some(({attrs}) => attrs.clipPath === "url(#demo-silhouette-clip)"));
  assert.ok(elements.some(({attrs}) => attrs["data-muscle-id"] === "brachialis_left"));
  for (const {attrs} of elements) {
    if (attrs.id) assert.ok(attrs.id.startsWith("demo-"));
    if (attrs.href) assert.ok(elements.some(other => "#" + other.attrs.id === attrs.href));
    assert.ok(Object.keys(attrs).every(key => !key.includes("-") || /^(aria|data)-/.test(key)));
  }
  assert.throws(() => view.drawing({}, {prefix: "bad prefix"}), TypeError);
});

test("cover opacity honors selection, sided overrides, zero and untouched defaults", () => {
  const highlights = {biceps: 0.75, brachialis: 1};
  const config = {highlights, internal_muscles: {ghost_opacity: 0.21, highlighted_opacity: 0.8}};
  const opacity = Object.fromEntries(overlays(config));
  assert.equal(opacity.biceps_left, 0.8);
  assert.equal(opacity.biceps_right, 0.8);
  assert.equal(opacity.brachioradialis_muscle_left, 0.21);
  assert.ok(overlays({highlights}).every(([, value]) => value === 0.28));
  const specific = {...config, internal_muscles: {...config.internal_muscles,
    opacity_by_id: {biceps_left: 0, biceps: 1}}};
  const overrides = Object.fromEntries(overlays(specific));
  assert.equal(overrides.biceps_left, 0);
  assert.equal(overrides.biceps_right, 1);
  const arms = view.drawing({...specific, camera: {isolate: "arms"}});
  assert.equal(arms.attrs["data-anatomy-regions"], "arm_left arm_right");
  const separated = {...config, anatomy_grouping: {biceps: "separated"},
    internal_muscles: {...config.internal_muscles, opacity_by_id: {biceps: 0.66, "biceps.long_head_left": 0.9}}};
  const heads = Object.fromEntries(overlays(separated));
  assert.equal(heads.biceps_brachii_long_left, 0.9);
  assert.equal(heads.biceps_brachii_short_left, 0.66);
  for (const mode of ["none","cutaway"]) {
    assert.deepEqual(overlays({...config, internal_muscles:{...config.internal_muscles, mode}}), []);
  }
  for (const internal_muscles of [{highlighted_opacity: -0.1}, {opacity_by_id:{biceps: 1.01}},
    {opacity_by_id:{missing: 0.5}}, {opacity_by_id:{biceps: NaN}}]) {
    assert.throws(() => view.render({highlights, internal_muscles}), RangeError);
  }
});
