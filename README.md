# Muscle Map SVG

Highlight muscles in a browser, a React app, or a server-generated SVG. Choose from 42 views and highlight 150 muscle regions, including individual heads and segments. Select either side or both. The JavaScript renderer works without a DOM or runtime dependencies. React is an optional peer.

<p align="center">
  <img width="30%" src="https://raw.githubusercontent.com/thomasmikava/muscle-map-svg/main/examples/front.svg" alt="Front view highlighting the chest and arms">
  <img width="30%" src="https://raw.githubusercontent.com/thomasmikava/muscle-map-svg/main/examples/back.svg" alt="Back view highlighting the trapezius, lats and glutes">
  <img width="30%" src="https://raw.githubusercontent.com/thomasmikava/muscle-map-svg/main/examples/layers.svg" alt="A translucent highlighted biceps over the brachialis">
</p>

~~~sh
npm install muscle-map-svg
~~~

## JavaScript

~~~js
import {loadView} from "muscle-map-svg";

const view = await loadView("male-front");
const config = {
  highlights: {brachialis: 1, biceps: 0.6},
  internal_muscles: {mode: "ghost", highlighted_opacity: 0.7},
  camera: {isolate: "arm_left"},
};
const svg = view.render(config); // standalone SVG string
~~~

In a browser, call `view.mount(container, config)` for an interactive SVG. The result has `update(config)`, `toSVG()` and `destroy()`. For synchronous CommonJS, use `require("muscle-map-svg/views/male-front").getView()`.

## React

~~~jsx
import {Anatomy} from "muscle-map-svg/react";

export function Back() {
  return <Anatomy view="female-back" aria-label="Back muscles"
    config={{highlights: {latissimus_dorsi: 1}, camera: {framing: "upper_body"}}}
    style={{width: "100%", height: 360}} />;
}
~~~

## Pick a view and adjust depth

- Import `viewNames` for available angles. Browse `view.leaves` for labels, `view.ids` for selectors and `view.drawableIds` for muscles present at this angle.
- Use intensities from 0 to 1 or `{intensity: 1, color: "#ff8244"}`. Unsided selectors highlight both sides.
- In ghost mode, `ghost_opacity` controls foreground layers. `highlighted_opacity` keeps a selected covering muscle more visible. Use `opacity_by_id` for individual overrides.

Need a different angle? [Compile a view from the repository](https://github.com/thomasmikava/muscle-map-svg/blob/main/docs/REFERENCE.md#compile-and-export-locally) with custom yaw and pitch. Load the generated JSON with `createView(data)`.

Includes TypeScript declarations. Use Node 20.10+ or a modern browser or bundler with JSON import attributes. The optional React adapter requires React 18+.

[API and examples](https://github.com/thomasmikava/muscle-map-svg/blob/main/docs/REFERENCE.md) · [Run the studio](https://github.com/thomasmikava/muscle-map-svg/blob/main/docs/REFERENCE.md#run-the-examples) · [AI guide](https://github.com/thomasmikava/muscle-map-svg/blob/main/llms.txt)

Code is MIT. The illustrative atlas and projections use CC BY-SA 4.0, with data from Fit Mit With, Z-Anatomy and BodyParts3D. [Credits and redistribution](https://github.com/thomasmikava/muscle-map-svg/blob/main/NOTICE.md).
