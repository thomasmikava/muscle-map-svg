import {REGION_LABELS} from "./regions.mjs";

const TIERS = {primary: 1, secondary: 0.65, stabilizer: 0.35};
const DEFAULTS = {
  width: 900,
  height: 1200,
  gap_px: 3.5,
  silhouette_fill: "#132d42",
  inactive_fill: "#29495c",
  inactive_detail: "major",
  rounding: 1,
  path_precision: 3,
  expose_rectus: true,
  expose_pectoral_origin: false,
  highlight_fill: "#ff6054",
  optimize: true,
};

const MAJOR = new Set([
  "deltoids", "deltoid_anterior", "deltoid_lateral", "deltoid_posterior",
  "chest", "pectoralis_major_clavicular", "pectoralis_major_sternocostal",
  "pectoralis_major_abdominal", "biceps", "biceps_brachii_long", "biceps_brachii_short",
  "triceps", "triceps_long", "triceps_lateral", "rectus_abdominis",
  "rectus_abdominis_upper", "rectus_abdominis_lower", "external_oblique",
  "trapezius", "trapezius_upper", "trapezius_middle", "trapezius_lower",
  "latissimus_dorsi", "gluteus_maximus", "gluteus_medius", "rectus_femoris",
  "vastus_lateralis", "vastus_medialis", "biceps_femoris", "biceps_femoris_long",
  "semitendinosus", "semimembranosus", "gastrocnemius", "gastrocnemius_lateral",
  "gastrocnemius_medial", "tibialis_anterior",
]);

function major(id) {
  const key = id.replace(/_(left|right)$/, "");
  return MAJOR.has(key) || key.startsWith("rectus_abdominis_segment_");
}

function fields(value, name, allowed) {
  if (value === undefined) return {};
  if (!value || Array.isArray(value) || typeof value !== "object") {
    throw new TypeError(name + " must be an object");
  }
  for (const key of Object.keys(value)) {
    if (allowed && !allowed.includes(key)) throw new TypeError("Unknown " + name + " field " + key);
  }
  return value;
}

function number(value, fallback, min, max, label) {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(label + " must be between " + min + " and " + max);
  }
  return value;
}

function bool(value, fallback, label) {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new TypeError(label + " must be a boolean");
  return value;
}

function hex(value) {
  if (typeof value !== "string" || !/^#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{6})$/.test(value)) {
    throw new TypeError("Expected a hex color, received " + String(value));
  }
  const color = value.toLowerCase();
  return color.length === 4 ? "#" + [...color.slice(1)].map(c => c + c).join("") : color;
}

function intensity(value) {
  if (typeof value === "string" && Object.hasOwn(TIERS, value)) return TIERS[value];
  if (typeof value !== "number") throw new TypeError("Expected an intensity or a named tier");
  return number(value, 0, 0, 1, "Intensity");
}

export function configuration(config, view) {
  const input = fields(config, "configuration", [
    "anatomy_grouping", "highlights", "internal_muscles", "styling", "camera",
  ]);
  const camera = fields(input.camera, "camera", ["framing", "zoom", "auto_frame", "isolate",
    "hide_regions", "single_symmetric_limb"]);
  const framing = camera.framing ?? "full_body";
  if (!Object.hasOwn(view.frames, framing)) throw new RangeError("Unknown framing preset " + framing);
  const isolate = camera.isolate ?? false;
  if (isolate !== false && isolate !== "auto" &&
      (typeof isolate !== "string" || !Object.hasOwn(REGION_LABELS, isolate))) {
    throw new RangeError("Unknown isolation region " + isolate);
  }
  const hideRegions = camera.hide_regions ?? [];
  if (!Array.isArray(hideRegions) || hideRegions.some(part =>
    typeof part !== "string" || !Object.hasOwn(REGION_LABELS, part))) {
    throw new RangeError("hide_regions must contain known body region names");
  }
  const rawStyling = fields(input.styling, "styling", [...Object.keys(DEFAULTS), "palette"]);
  const detail = rawStyling.inactive_detail ?? DEFAULTS.inactive_detail;
  if (detail !== "major" && detail !== "all") throw new RangeError("inactive_detail must be major or all");
  const pathPrecision = number(rawStyling.path_precision, DEFAULTS.path_precision, 0, 6, "Path precision");
  if (!Number.isInteger(pathPrecision)) throw new RangeError("Path precision must be an integer");
  const silhouette = hex(rawStyling.silhouette_fill ?? DEFAULTS.silhouette_fill);
  const styling = {
    detail: view.about.cutaway ? "all" : detail, pathPrecision,
    rounding: number(rawStyling.rounding, DEFAULTS.rounding, 0, 1, "Rounding"),
    exposeRectus: bool(rawStyling.expose_rectus, DEFAULTS.expose_rectus, "expose_rectus"),
    exposePectoralOrigin: bool(rawStyling.expose_pectoral_origin, DEFAULTS.expose_pectoral_origin,
      "expose_pectoral_origin"),
    width: number(rawStyling.width, DEFAULTS.width, 1, 16384, "Canvas width"),
    height: number(rawStyling.height, DEFAULTS.height, 1, 16384, "Canvas height"),
    gap: number(rawStyling.gap_px, DEFAULTS.gap_px, 0, 64, "Gap width"),
    silhouette: view.about.cutaway ? blend(silhouette, "#e7e4da", .68) : silhouette,
    inactive: rawStyling.inactive_fill === "hidden" ? null :
      hex(rawStyling.inactive_fill ?? DEFAULTS.inactive_fill),
    highlight: hex(rawStyling.highlight_fill ?? DEFAULTS.highlight_fill),
    optimize: bool(rawStyling.optimize, DEFAULTS.optimize, "optimize"),
    palette: fields(rawStyling.palette, "palette", Object.keys(TIERS)),
  };
  styling.palette = Object.fromEntries(Object.entries(styling.palette)
    .map(([name, color]) => [name, hex(color)]));
  const internal = typeof input.internal_muscles === "string" ? {mode: input.internal_muscles} :
    fields(input.internal_muscles, "internal_muscles", ["mode", "ghost_opacity", "highlighted_opacity", "opacity_by_id"]);
  const mode = internal.mode ?? "ghost";
  if (!["cutaway", "ghost", "none"].includes(mode)) {
    throw new RangeError("Unknown internal muscle mode " + mode);
  }
  const ghostOpacity = number(internal.ghost_opacity, 0.28, 0, 1, "Ghost opacity");
  return {
    styling, mode, ghostOpacity,
    highlightedOpacity: number(internal.highlighted_opacity, ghostOpacity, 0, 1, "Highlighted opacity"),
    opacityById: fields(internal.opacity_by_id, "opacity_by_id"),
    framing, zoom: number(camera.zoom, 1, 0.01, 128, "Zoom"),
    autoFrame: bool(camera.auto_frame, false, "auto_frame"),
    isolate, hideRegions,
    singleSymmetricLimb: bool(camera.single_symmetric_limb, true, "single_symmetric_limb"),
    grouping: fields(input.anatomy_grouping, "anatomy_grouping"),
    highlights: fields(input.highlights, "highlights"),
  };
}

function selections(requested, taxonomy, interpret) {
  const choices = new Map();
  for (const [selector, raw] of Object.entries(requested)) {
    if (!Object.hasOwn(taxonomy.selectors, selector)) throw new RangeError("Unknown anatomy ID " + selector);
    const targets = taxonomy.selectors[selector];
    const value = interpret(raw, selector, targets);
    // A sided ID takes precedence even when it is declared before a bilateral ID.
    const sided = /_(left|right)$/.test(selector);
    for (const target of targets) {
      const existing = choices.get(target);
      if (existing?.sided && !sided) continue;
      if (existing?.sided === sided && JSON.stringify(existing.value) !== JSON.stringify(value)) {
        throw new TypeError("Conflicting values for " + target + " through aliases");
      }
      choices.set(target, {sided, value});
    }
  }
  return new Map([...choices].map(([id, selection]) => [id, selection.value]));
}

function highlight(raw, styling) {
  const object = raw && typeof raw === "object" ? fields(raw, "highlight", ["intensity", "color"]) :
    {intensity: raw};
  const amount = intensity(object.intensity);
  const color = object.color !== undefined ? hex(object.color) :
    (styling.palette[object.intensity] ?? styling.highlight);
  return {amount, color: amount ? color : styling.highlight};
}

function blend(base, target, amount) {
  let color = "#";
  for (const start of [1, 3, 5]) {
    const from = Number.parseInt(base.slice(start, start + 2), 16);
    const to = Number.parseInt(target.slice(start, start + 2), 16);
    color += Math.round(from + amount * (to - from)).toString(16).padStart(2, "0");
  }
  return color;
}

export function resolve(taxonomy, options) {
  const groups = new Map(Object.entries(taxonomy.groups));
  const covers = new Map(Object.entries(taxonomy.covers));
  const defaults = new Set(taxonomy.default_united);
  const overridden = selections(options.grouping, taxonomy, (mode, selector, ids) => {
    if (ids.some(id => !groups.has(id))) throw new TypeError(selector + " is not an anatomy group");
    if (mode !== "united" && mode !== "separated") {
      throw new TypeError("Group " + selector + " must be united or separated");
    }
    return mode;
  });
  const united = id => overridden.get(id) === "united" ||
    (!overridden.has(id) && defaults.has(id));
  const explicit = selections(options.highlights, taxonomy, raw => highlight(raw, options.styling));
  const opacity = selections(options.opacityById, taxonomy, (value, id) =>
    number(value, options.ghostOpacity, 0, 1, "Opacity for " + id));
  const parent = new Map();
  for (const [group, members] of groups) for (const id of members) parent.set(id, group);

  const display = new Map();
  const active = new Map();

  function firstExplicit(node, choices) {
    while (node) {
      if (choices.has(node)) return choices.get(node);
      node = parent.get(node);
    }
    return null;
  }

  function selectedDescendants(node, choices) {
    if (choices.has(node) && (!groups.has(node) || united(node))) return [choices.get(node)];
    const children = (groups.get(node) ?? []).flatMap(child => selectedDescendants(child, choices));
    return children.length ? children : choices.has(node) ? [choices.get(node)] : [];
  }

  // An explicit united group wins. Only split the surface if callers
  // request distinct values for its individual members.
  function choice(owner, choices, equal, label) {
    if (choices.has(owner)) return choices.get(owner);
    if (groups.has(owner)) {
      const children = groups.get(owner).flatMap(child => selectedDescendants(child, choices));
      if (children.some(child => !equal(child, children[0]))) {
        throw new TypeError("Conflicting " + label + " in " + owner + ". Set a group value or separate it.");
      }
      if (children.length) return children[0];
    }
    return firstExplicit(owner, choices);
  }

  const ghostOpacities = new Map();
  for (const {id} of taxonomy.leaves) {
    let owner = id;
    for (let group = parent.get(id); group; group = parent.get(group)) {
      if (united(group)) owner = group;
    }
    display.set(id, owner);
    if (active.has(owner)) continue;
    const selected = choice(owner, explicit,
      (a, b) => a.amount === b.amount && a.color === b.color, "highlights");
    active.set(owner, selected ?? {amount: 0, color: options.styling.highlight});
    ghostOpacities.set(owner, (opacity.size ? choice(owner, opacity, Object.is, "opacities") : undefined)
      ?? (selected?.amount ? options.highlightedOpacity : options.ghostOpacity));
  }

  const fills = new Map();
  for (const [id, value] of active) {
    fills.set(id, value.amount ?
      blend(options.styling.inactive ?? options.styling.silhouette, value.color, value.amount) :
      options.styling.detail === "all" || major(id) ? options.styling.inactive : null);
  }

  const deep = new Set();
  if (options.mode !== "none") {
    for (const [id, value] of explicit) {
      if (!value.amount) continue;
      if (covers.has(id) && active.get(display.get(id))?.amount) deep.add(id);
      const group = groups.get(id);
      if (group?.every(member => covers.has(member))) {
        for (const member of group) {
          if (active.get(display.get(member))?.amount &&
              (explicit.get(member)?.amount ?? value.amount)) deep.add(member);
        }
      }
    }
  }
  return {display, active, fills, covers, deep, ghostOpacities};
}
