# Muscle Map SVG reference

[Getting started](https://github.com/thomasmikava/muscle-map-svg/blob/main/README.md) · [Configuration](#configuration) · [Entry points](#loading-and-export-options) · [Compiler](#compile-and-export-locally)

## Quick start

~~~sh
npm install muscle-map-svg
~~~

~~~js
import {loadView} from "muscle-map-svg";

const view = await loadView("male-front");
const config = {
  highlights: {biceps: "primary", chest: 0.6},
  camera: {framing: "upper_body"},
  styling: {width: 420, height: 520, highlight_fill: "#ef7344"},
};
const svgText = view.render(config);
~~~

In a browser, mount the drawing once and update its colors or framing in place. Each update accepts a complete configuration.

~~~js
const figure = view.mount(document.querySelector("#figure"), config);
figure.update({...config, highlights: {biceps_left: "primary"}});
const exported = figure.toSVG();
figure.destroy();
~~~

The CommonJS entry has the same API. A fixed-angle subpath also supports synchronous rendering.

~~~js
const {getView} = require("muscle-map-svg/views/female-back");
const view = getView();
const svg = view.render({highlights: {latissimus_dorsi: 1}});
~~~

Use Node 20.10 or later, or a modern browser or bundler with JSON import attributes. TypeScript declarations ship with both module formats.

## Highlight a muscle under another one

The example below keeps the orange biceps visible over the blue brachialis. Unselected covering muscles fade to 18%. Selected coverings retain 70% opacity. The left biceps alone uses 85%.

~~~js
const arm = await loadView("male-front");
const config = {
  highlights: {
    brachialis: {intensity: 1, color: "#0077ef"},
    biceps: {intensity: 1, color: "#ff8c43"},
  },
  internal_muscles: {
    mode: "ghost",
    ghost_opacity: 0.18,
    highlighted_opacity: 0.7,
    opacity_by_id: {biceps_left: 0.85},
  },
};
const svg = arm.render(config);
~~~

Opacity applies to translucent coverings. It ranges from 0 (transparent) to 1 (opaque). An explicit selector takes precedence over the highlighted value, which defaults to `ghost_opacity`. Sided selectors override bilateral ones. To assign different opacities to individual heads of a united muscle, first separate that group. A foreground muscle that remains a solid target keeps its normal fill. The angle determines which layers can be revealed.

## React

Install React 18 or later in the consuming app. A string view loads asynchronously. Pass a prepared view object, for example the result of `getView()`, for synchronous rendering or server-side output.

~~~jsx
import {Anatomy} from "muscle-map-svg/react";

export default function Exercise() {
  return (
    <Anatomy
      view="female-front"
      aria-label="Elbow flexors"
      config={{
        highlights: {biceps: 1, brachialis: 0.9},
        internal_muscles: {highlighted_opacity: 0.65},
        camera: {isolate: "arm_left"},
      }}
      style={{width: "100%", height: 340}}
      loading={<span>Loading diagram…</span>}
      fallback={<span>Diagram unavailable</span>}
      onMuscleHover={id => console.log(id)}
    />
  );
}
~~~

The component renders SVG elements directly. It accepts `className`, `style`, `aria-label`, `loading`, `fallback`, `onError(error)` and `onMuscleHover(id)`. The hover callback receives the visible path’s muscle ID or `null` on exit. Keep essential labels available to touch and keyboard users too. A supplied accessible label replaces the default SVG title.

For a plugin runtime with its own React instance and asset resolver, import `createAnatomyComponent` from `muscle-map-svg/react-factory` and pass `(React, loadView)`. The supplied loader receives a view name and returns a prepared view or a promise for one. The factory imports neither React nor any projection files.

## Find a muscle or angle

~~~js
import {loadView, viewNames} from "muscle-map-svg";

console.log(viewNames); // e.g. male-front, female-three_quarter_back
const view = await loadView("female-front");
console.log(view.leaves.filter(item => item.label.includes("Biceps")));
console.log(view.catalog.groups.biceps_left); // the two left biceps heads
console.log(view.catalog.selectors.biceps);   // both arms
~~~

`view.ids` lists all accepted selectors, including aliases. `view.drawableIds` lists the leaf IDs present at any depth in this view. A deep muscle might need a cutaway or translucent cover to be visible. `view.groups` lists group IDs. `view.leaves` includes the label, side, body part, layer and an optional regional `cutaway` name. Some regions only appear in their dedicated cutaway. `view.about` contains provenance and camera angles. `view.precision` describes the projection grid. `view.catalog.covers` describes which foreground muscles can reveal deeper targets.

### Loading and export options

The npm archive contains all projections. The entry module holds a table of literal dynamic imports. In a browser build with code splitting enabled, each view loads on demand. Keep the returned view for repeated updates so it can reuse decoded contours. Use a fixed subpath to include just one angle in a single-file bundle.

| Entry | Purpose |
| --- | --- |
| `muscle-map-svg` | `loadView(name)` prepares a renderer. `loadViewData(name)` returns a copy of the raw projection. Both are asynchronous. |
| `muscle-map-svg/views/male-front` | Synchronous `getView()` and `getViewData()`. Replace `male-front` with any entry from `viewNames`. |
| `muscle-map-svg/views/male-front.json` | Raw JSON for a separate asset pipeline. |
| `muscle-map-svg/core` | `createView(data)`, `parseView(text)`, `decodeContours(data)` and `REGION_LABELS`. No built-in view imports. |
| `muscle-map-svg/react` | `Anatomy` component with the built-in view loader. |
| `muscle-map-svg/react-factory` | `createAnatomyComponent` for hosts supplying their own loader. |

For SVG trees, call `view.drawing(config, {prefix: "figure-1-", react: true})`. Nodes have `name`, `attrs` and optional `children` (text or a list of nodes). By default the renderer uses standard SVG attribute names and a unique prefix. Set `react: true` for JSX names like `fillRule` and `clipPath`. Use a distinct prefix for each drawing on the same page. Prefixes accept letters, digits, underscores and hyphens.

## Run the examples

The [GitHub repository](https://github.com/thomasmikava/muscle-map-svg) includes the compiler, source meshes, review notes and development tools. The package contains the runtime and compiled projections.

~~~sh
git clone https://github.com/thomasmikava/muscle-map-svg.git
cd muscle-map-svg
npm ci
npm test
npm run build:studio
~~~

`npm test` builds and verifies both module formats, the projections, and the rendering behavior. `npm run build` rebuilds the JavaScript package without running the tests. Run `node tools/build_examples.mjs` after building to regenerate the illustrations in the README.

Open `examples/viewer.html` after the studio build. This standalone page embeds sixteen surface angles and five cutaways per figure. Drag or use the arrow keys to rotate. Choose muscles, colors, grouping, framing, and cover opacity. Export a standalone SVG or save the configuration as JSON.

For the [interactive depth example](https://github.com/thomasmikava/muscle-map-svg/blob/main/examples/depth.html) and DOM integration test, start a local server from the repository root.

~~~sh
python3 -m http.server 8000 --bind 127.0.0.1
~~~

Open [the depth controls](http://127.0.0.1:8000/examples/depth.html) or [the DOM test](http://127.0.0.1:8000/tests/browser.html). The test reports `PASS` after checking updates, export and independent mounts.

## Compile and export locally

The included views are ready to use. For custom views, install CPython 3.12 for the compiler and Node 20.10 or newer for command-line SVG exports. Create an environment and install the Python compiler once. The models ship in the project. After installation, compilation and export use only local files.

~~~sh
uv sync --locked --python 3.12
uv run --offline --no-sync muscle-map-svg compile --sex female --yaw 27.5 --pitch -12 -o female-custom.json
uv run --offline --no-sync muscle-map-svg compile --sex female --preset pelvic_floor -o female-pelvic-floor.json
uv run --offline --no-sync muscle-map-svg render examples/chest.json --view female-custom.json -o chest.svg
uv run --offline --no-sync muscle-map-svg catalog --sex female
~~~

To render your custom projection in JavaScript, pass the generated data to the runtime. A prepared view also works as the `view` prop on `Anatomy`.

~~~js
import {createView} from "muscle-map-svg/core";
import projection from "./female-custom.json" with {type: "json"};

const custom = createView(projection);
const svg = custom.render({highlights: {biceps: 1}});
~~~

Regenerate the published projections or compare them byte for byte without changing the committed files. Both commands run from the repository root. Add, for example, `--sex male --preset front` to work on just one view.

~~~sh
uv run --offline --no-sync python -m tools.build_views
uv run --offline --no-sync python -m tools.build_views --check
~~~

The optional 3D inspector can be generated with `uv run --offline --no-sync python tools/build_pectoral_inspector.py anatomy_svg/assets/pectoral-reference.npz examples/pectoralis-3d.html`.

The [preset list](https://github.com/thomasmikava/muscle-map-svg/blob/main/anatomy_svg/assets/view-presets.json) contains sixteen surface angles at 22.5° intervals and five cutaways for the pelvic floor, rib cage and breathing, deep neck, deep spine, and hip adductors. Pass `--preset` to select one. Custom yaw is 0 to 360 degrees and pitch is −90 to 90 degrees. Positive yaw turns toward the figure's anatomical left and positive pitch looks down. The figure has a fixed pose. `--samples` selects the projection resolution and defaults to 2 samples per drawing unit. The compiler records the grid coordinates and depth order. Collinear runs are compressed without rounding contour positions. A contour is exact at that sampled resolution, while the atlas and projection determine the anatomical accuracy. The Python render command accepts JSON and YAML configuration files.

## Configuration

| Setting | Meaning |
| --- | --- |
| `anatomy_grouping` | Map of group ID to `united` or `separated`. Chest, biceps, triceps and abs start united. Set `abs` to `separated` for upper and lower regions and also separate `abs.upper` or `abs.lower` to address individual segments. |
| `highlights` | ID to intensity from 0 to 1, `primary` (1), `secondary` (0.65), `stabilizer` (0.35), or `{intensity, color}`. A numeric intensity blends from the inactive color toward the accent. |
| `internal_muscles` | `ghost` (default), `cutaway` or `none`. Use `{mode: "ghost", ghost_opacity: 0.28}` to set the opacity of the muscles over a highlighted deeper muscle. An explicitly highlighted deep muscle may reveal eligible structures from the current angle. |
| `camera` | `framing` accepts `full_body`, `upper_body`, `torso`, `arm_left`, `arm_right` or `legs`. `auto_frame` fits the visible highlighted geometry. `zoom` scales the framing and defaults to 1. `isolate` and `hide_regions` control which anatomical regions are drawn. |
| `styling` | `width` (900), `height` (1200), `silhouette_fill`, `inactive_fill` (hex or `hidden`), `highlight_fill`, tier `palette`, `gap_px` (3.5), `inactive_detail` (`major` or `all`), `rounding` (0–1), `path_precision` (0–6 decimal places), `expose_rectus` (true), `expose_pectoral_origin` (false), and `optimize` (true). The default shows fewer inactive shapes and keeps highlights selectable across the catalog. Gaps are bounded around thin structures. |

The unsided selector `biceps` applies to both arms. `biceps_left` overrides it on anatomical left. Aliases include `chest.clavicular`, `biceps.long_head`, `triceps.medial_head`, `abs.upper` and `abs.segment_01_left`. To highlight several heads at different intensities, separate the group or supply an explicit group highlight. The group highlight controls the united shape.

### Isolating anatomy

Set `camera.isolate` to `"auto"` to use the active highlights. Torso highlights keep the head and both arms as part of the upper body. Hip highlights keep the lower body. Leg and arm highlights can isolate those limbs. Bilateral limb highlights with matching colors, intensities, and subdivisions use the camera-facing side, or anatomical left at straight front and back. Set `single_symmetric_limb: false` to keep both sides.

Select an explicit region with `isolate: "upper_body"`, `"lower_body"`, `"head"`, `"torso"`, `"hips"`, `"arms"`, `"legs"`, `"feet"`, or any of `"arm_left"`, `"arm_right"`, `"leg_left"`, `"leg_right"`, `"foot_left"`, and `"foot_right"`. `hide_regions` accepts the same region names, such as `["head", "arms"]`. `auto_frame: true` can tighten the frame to the highlights inside the isolated area. SVG outputs with isolation include `data-anatomy-regions` listing the retained parts.

`view.supportsIsolation` reports whether compiled regional geometry is available. Regional edges are illustration cuts for the atlas pose. Recompile older custom projections to enable isolation. Regional cutaways have their own anatomy and framing.

The SDK embeds stable anatomy names as `data-anatomy-id` on groups and `data-muscle-id` on paths. Inline IDs are prefixed per instance so multiple viewers can share a page. Exported IDs are stable and unprefixed. Keep the original JSON when making additional configurations. `rounding: 0` uses the native contour turns. `expose_rectus: false` uses the projected depth order at the abdomen. Use `createView(data)` for parsed JSON, or `decodeContours(data, {grid: true})` to inspect the exact integer sample coordinates. The SDK also reads version 1 view SVGs.

The SVG silhouette closes small enclosed mesh openings, including around the jaw and ankles in profile. Larger gaps stay transparent. The compiler also masks narrow depth slits where a far surface would show through neighboring tissue. Recompile previously saved view JSON to apply the depth correction.

## Anatomy data and review status

The bundled **preview** atlas contains 292 source regions per figure. The male geometry comes from the Fit Mit With adaptation of Z-Anatomy and BodyParts3D. Its female model is an artist-authored adaptation of the male geometry with unverified proportions. Rectus abdominis segments use illustrative divisions along each source mesh. The anterior plate exposes them through the source abdominal sheath, as an optional illustration setting. The covered-muscle rules combine named anatomical relationships with region-based defaults, then use visible depth order for each compiled view.

The [training region pack](https://github.com/thomasmikava/muscle-map-svg/blob/main/anatomy_svg/assets/training-regions.json) adds 38 anatomical entries, including the diaphragm, external intercostals, and puborectalis. The dedicated cutaways show each region with its bony landmarks. The deeper entries remain selectable in the general catalog and can be highlighted in their cutaways. In the regional views, Ghost and Cutaway use the local depth order to show obscured muscles. Recompile previously saved custom views to pick up the expanded catalog.

A later atlas review requires registration and checking against the [NIH female body reference](https://3d.nih.gov/entries/3DPX-020992?version=2), [University of Denver lower-body meshes](https://digitalcommons.du.edu/visiblehuman/1/), and [original Visible Human sections](https://www.nlm.nih.gov/research/visible/getting_data.html). The current bundle carries its preview status in each SVG. The hands use BodyParts3D skin surfaces aligned to the original skeletal landmarks and joined at the atlas wrists. The fingers are posed with a relaxed curl and the palms turn slightly toward the thighs. The female hands use the same illustrative fit as the rest of that figure. Recompile older custom views to get the revised pose.

The pectoralis major and anterior deltoid use the full-resolution Z-Anatomy surfaces for the bundled atlases. An [anatomy audit](https://github.com/thomasmikava/muscle-map-svg/blob/main/PECTORALIS_REVIEW.md) records the source comparison and attachment checks. Open the generated 3D inspector to rotate the source surfaces and toggle the marked attachments, anterior deltoid, external oblique, and illustrative breast envelope. The chest example uses `expose_pectoral_origin: true` to show the abdominal band's origin through the overlying external oblique as a dissection plate.

The [label audit](https://github.com/thomasmikava/muscle-map-svg/blob/main/ANATOMY_LABEL_REVIEW.md) records the corrected upper and lower trapezius assignments and the checks on the other named subdivisions. The SDK applies the same assignment when loading older projection data from the two bundled atlases. Highlight and grouping IDs continue to name the anatomical regions.

`compile --asset-dir` and `catalog --asset-dir` accept a replacement atlas directory containing the matching map and GLB. Use baked positions in metres with Y up, anterior +Z and anatomical left +X. Preserve the source muscle IDs in each GLB node's `extras.muscleId`, update the map's GLB SHA-256 and supply named support and bone geometry in `extras.supportId` or `extras.boneId`. Optional `female-review.json` and `male-review.json` sidecars can record:

- `regions[id]` with `source`, `reviewed`, and arrays of world-coordinate `origin` and `insertion` landmarks.
- `rectus_abdominis.left` and `rectus_abdominis.right` with superior-to-inferior intersection positions in world Y metres.
- `covers[id]` with the allowed foreground muscle IDs and `credit` with added source and license information.

Catalog status reflects the review records supplied with the pack. The code uses the MIT license. Bundled meshes and their derived SVGs use CC BY-SA 4.0 and preserve the [upstream attribution](https://github.com/thomasmikava/muscle-map-svg/blob/main/anatomy_svg/assets/ATTRIBUTION.txt).
