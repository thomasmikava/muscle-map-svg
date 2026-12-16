const ARMS = ["arm_left", "arm_right"];
const FEET = ["foot_left", "foot_right"];
const LEGS = ["leg_left", "leg_right", ...FEET];
const UPPER = ["head", "torso", ...ARMS];
const LOWER = ["hips", ...LEGS];
export const BODY_PARTS = [...UPPER, ...LOWER];

export const REGION_LABELS = Object.freeze({
  full_body: "Full body", upper_body: "Upper body", lower_body: "Lower body",
  head: "Head", torso: "Torso", hips: "Hips",
  arms: "Both arms", arm_left: "Left arm", arm_right: "Right arm",
  legs: "Both legs", leg_left: "Left leg", leg_right: "Right leg",
  feet: "Both feet", foot_left: "Left foot", foot_right: "Right foot",
});

const regions = {
  ...Object.fromEntries(BODY_PARTS.map(part => [part, [part]])),
  full_body: BODY_PARTS, upper_body: UPPER, lower_body: LOWER,
  arms: ARMS, legs: LEGS, feet: FEET,
  leg_left: ["leg_left", "foot_left"], leg_right: ["leg_right", "foot_right"],
};
const opposite = id => id.replace(/_(left|right)$/, (_, side) => side === "left" ? "_right" : "_left");
const unsided = id => id.replace(/_(left|right)$/, "");

export function isolationParts(view, resolved, options) {
  if (!view.regional || (!options.isolate && !options.hideRegions.length)) return null;
  const selected = view.taxonomy.leaves.flatMap(leaf => {
    const display = resolved.display.get(leaf.id);
    const value = resolved.active.get(display);
    return value?.amount && BODY_PARTS.includes(leaf.part) ? [{...leaf, display, value}] : [];
  });
  const auto = options.isolate === "auto" && selected.length > 0;
  const wholeUpper = selected.some(({part}) => part === "torso" || part === "head");
  const wholeLower = selected.some(({part}) => part === "hips");
  const parts = new Set(auto ? [
    ...(wholeUpper ? UPPER : []), ...(wholeLower ? LOWER : []),
    ...selected.flatMap(({part}) => regions[part]),
  ] : regions[options.isolate && options.isolate !== "auto" ? options.isolate : "full_body"]);
  for (const hide of options.hideRegions) for (const part of regions[hide]) parts.delete(part);

  function collapse(group) {
    const left = regions[group].filter(part => part.endsWith("_left"));
    const both = left.filter(part => parts.has(part) && parts.has(opposite(part)));
    if (!both.length || left.some(part => parts.has(part) !== parts.has(opposite(part)))) return;
    const signature = side => JSON.stringify(selected.filter(({part}) =>
      part.endsWith("_" + side) && regions[group].includes(part)).map(({id, display, value}) =>
      [unsided(id), unsided(display), value.amount, value.color, resolved.ghostOpacities.get(display)]).sort((a, b) => a[0].localeCompare(b[0])));
    const primary = signature("left");
    if (primary === "[]" || primary !== signature("right")) return;
    const nearer = Math.sin(view.about.yaw * Math.PI / 180) < -1e-8 ? "right" : "left";
    for (const part of both) parts.delete(nearer === "left" ? opposite(part) : part);
  }

  if (options.singleSymmetricLimb) {
    if ((auto && !wholeUpper) || options.isolate === "arms") collapse("arms");
    if ((auto && !wholeLower) || options.isolate === "legs" || options.isolate === "feet") {
      collapse(options.isolate === "feet" ? "feet" : "legs");
    }
  }
  return parts.size === BODY_PARTS.length ? null : BODY_PARTS.filter(part => parts.has(part));
}

export function restrictProjection(view, parts) {
  const {ids, regional} = view;
  const allowed = new Set(parts);
  const lookup = regional.parts.flatMap(part => ids.map(id => allowed.has(part) ? id : ""));
  const stacks = [];
  let bounds = null;
  for (const [index, stack] of regional.stacks.entries()) {
    const visible = [...new Set(stack.map(code => lookup[code]).filter(Boolean))];
    stacks.push(visible);
    if (!visible.length) continue;
    const box = regional.bounds[index];
    bounds = bounds ? [Math.min(bounds[0], box[0]), Math.min(bounds[1], box[1]),
      Math.max(bounds[2], box[2]), Math.max(bounds[3], box[3])] : [...box];
  }
  return {stacks, bounds};
}
