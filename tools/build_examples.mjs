import {writeFile} from "node:fs/promises";
import {loadView} from "muscle-map-svg";

const panels = [
  ["front", "male-front", {chest: 1, deltoids: 0.6, biceps: 0.65, abs: 0.35}],
  ["back", "female-back", {trapezius: 0.8, latissimus_dorsi: 1, gluteus_maximus: 0.7}],
  ["layers", "male-three_quarter_front", {
    biceps_left: {intensity: 1, color: "#ff773e"},
    brachialis_left: {intensity: 1, color: "#00b7df"},
  }],
];

for (const [name, source, highlights] of panels) {
  const view = await loadView(source);
  const svg = view.render({
    highlights,
    camera: name === "layers" ? {isolate: "arm_left", zoom: 0.95} : {},
    internal_muscles: {ghost_opacity: 0.16, highlighted_opacity: 0.62},
    styling: {
      width: 240, height: 310, silhouette_fill: "#182d42", inactive_fill: "#486780",
      highlight_fill: "#ff8147", gap_px: 1.1,
    },
  });
  await writeFile("examples/" + name + ".svg", svg);
}
