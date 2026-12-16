import {configuration, resolve} from "./configuration.mjs";
import {assemble, classify, coord, exposePectoralOrigin, exposeRectus, findOccluders, indexEdges, pathsFor, unpackEdges, viewport} from "./geometry.mjs";
import {BODY_PARTS, isolationParts, restrictProjection} from "./regions.mjs";
export {REGION_LABELS} from "./regions.mjs";

const NS = "http://www.w3.org/2000/svg";
const ANATOMY_ID = /^[a-z][a-z0-9_]*$/;
const VIEW_METADATA = /<metadata id="anatomy-view">([^<]*)<\/metadata>/;
const LEGACY_TRAPEZIUS_ATLASES = new Set([
  "d80bebc4045069b660ca8e7afe599d76d15ccc7d96410b3727c600ef01d24e54",
  "cf5350b62fdb42702b9227a4e8ec4fc1a7bffffef2601cc1c7cc57a72b3bfc99",
]);
const TRAPEZIUS_BINDINGS = Object.freeze({
  trapezius_upper_left: "trapezius_lower_left",
  trapezius_lower_left: "trapezius_upper_left",
  trapezius_upper_right: "trapezius_lower_right",
  trapezius_lower_right: "trapezius_upper_right",
});
let sequence = 0;

function validBox(box) {
  return Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) &&
    box[0] <= box[2] && box[1] <= box[3];
}

function validateGraph(stacks, bounds, edges, validOwner) {
  if (!Array.isArray(stacks) || stacks[0]?.length !== 0 || !Array.isArray(bounds) ||
      bounds.length !== stacks.length || bounds[0] !== null || !bounds.slice(1).every(validBox) ||
      !Array.isArray(edges)) throw new TypeError("Malformed anatomy SVG projection");
  for (const stack of stacks) {
    if (!Array.isArray(stack) || stack.some(id => !Number.isInteger(id) || !validOwner(id))) {
      throw new TypeError("Invalid anatomy SVG depth stack");
    }
  }
  for (const [from, to, left, right, start, end, limit, points] of edges) {
    if (![from, to, left, right, start, end].every(Number.isSafeInteger) ||
        left < 0 || right < 0 || left >= stacks.length || right >= stacks.length ||
        start < 0 || start > 3 || end < 0 || end > 3 || !Number.isFinite(limit) ||
        limit <= 0 || !Array.isArray(points) || points.length < 2 || points[0].length !== 2 ||
        points.some(row => !Array.isArray(row) || ![2, 6].includes(row.length) ||
          !row.every(Number.isFinite))) {
      throw new TypeError("Invalid anatomy SVG contour");
    }
  }
}

function validate(view, edges) {
  if (!view || ![1, 2].includes(view.version)) throw new TypeError("Unsupported anatomy view format");
  const {about, ids, stacks, bounds, frames, taxonomy} = view;
  if (!["female", "male"].includes(about?.sex) || !Number.isFinite(about.yaw) ||
      !Number.isFinite(about.pitch) || typeof about.credit !== "string" ||
      !Array.isArray(ids) || ids[0] !== "" || ids[1] !== "silhouette" ||
      !ids.slice(1).every(id => typeof id === "string" && ANATOMY_ID.test(id)) ||
      new Set(ids).size !== ids.length || !validBox(frames?.full_body) || !Object.values(frames).every(validBox) ||
      !taxonomy?.groups || !taxonomy.selectors || !taxonomy.covers ||
      !Array.isArray(taxonomy.leaves) || !Array.isArray(taxonomy.default_united)) {
    throw new TypeError("Malformed anatomy SVG asset");
  }
  validateGraph(stacks, bounds, edges, id => id > 0 && id < ids.length);
  const leafIds = new Set(taxonomy.leaves.map(row => row.id));
  if (leafIds.size !== ids.length - 2 || ids.slice(2).some(id => !leafIds.has(id))) {
    throw new TypeError("Anatomy SVG catalog and depth IDs differ");
  }
  const parents = new Map();
  const groups = Object.entries(taxonomy.groups);
  const targets = new Set([...leafIds, ...groups.map(([id]) => id)]);
  for (const [id, children] of groups) {
    if (!ANATOMY_ID.test(id) || leafIds.has(id) || !Array.isArray(children) || !children.length) {
      throw new TypeError("Invalid anatomy SVG group " + id);
    }
    for (const child of children) {
      if (!targets.has(child) || parents.has(child)) throw new TypeError("Invalid group member " + child);
      parents.set(child, id);
    }
  }
  for (const id of parents.keys()) {
    let cursor = id;
    for (let steps = 0; parents.has(cursor); steps++) {
      if (steps >= parents.size) throw new TypeError("Anatomy SVG taxonomy contains a cycle");
      cursor = parents.get(cursor);
    }
  }
  for (const selectors of Object.values(taxonomy.selectors)) {
    if (!Array.isArray(selectors) || !selectors.length || selectors.some(id => !targets.has(id))) {
      throw new TypeError("Invalid anatomy SVG selector");
    }
  }
  for (const [id, covers] of Object.entries(taxonomy.covers)) {
    if (!leafIds.has(id) || !Array.isArray(covers) || covers.some(cover => !leafIds.has(cover))) {
      throw new TypeError("Invalid anatomy SVG coverage map");
    }
  }
}

function escape(text) {
  return String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function embedded(value) {
  return JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026");
}

function attributes(values) {
  return Object.entries(values).map(([key, value]) => " " + key + '="' + escape(value).replaceAll('"', "&quot;") + '"').join("");
}

function element(name, attrs, children) {
  return {name, attrs, children};
}

// Only these SVG attributes use a different JSX spelling. Keep aria-*
// and data-* intact, and leave the standard SVG tree untouched by default.
const REACT_NAMES = {
  "stroke-width": "strokeWidth", "stroke-linejoin": "strokeLinejoin",
  "stroke-linecap": "strokeLinecap", "clip-path": "clipPath",
  "clip-rule": "clipRule", "fill-rule": "fillRule", "pointer-events": "pointerEvents",
};

function reactAttributes(node) {
  node.attrs = Object.fromEntries(Object.entries(node.attrs).map(([key, value]) =>
    [REACT_NAMES[key] ?? key, value]));
  if (Array.isArray(node.children)) node.children.forEach(reactAttributes);
  return node;
}

function markup(node, compact, depth = 0) {
  const indent = compact ? "" : "  ".repeat(depth);
  const open = indent + "<" + node.name + attributes(node.attrs);
  if (node.children === undefined) return open + "/>";
  if (typeof node.children === "string") return open + ">" + escape(node.children) + "</" + node.name + ">";
  const sep = compact ? "" : "\n";
  return open + ">" + sep + node.children.map(child => markup(child, compact, depth + 1)).join(sep) +
    sep + indent + "</" + node.name + ">";
}

function describe(about) {
  if (about.cutaway) return about.sex[0].toUpperCase() + about.sex.slice(1) + " " +
    about.cutaway.replaceAll("_", " ") + " cutaway";
  return about.sex[0].toUpperCase() + about.sex.slice(1) + " anatomical view, yaw " +
    about.yaw + "°, pitch " + about.pitch + "°";
}

function rootAttributes(state) {
  return {
    width: state.options.styling.width,
    height: state.options.styling.height,
    viewBox: state.frame.values.map(value => coord(value)).join(" "),
    preserveAspectRatio: "xMidYMid meet",
    role: "img",
    "aria-label": state.title,
    ...(state.parts ? {"data-anatomy-regions": state.parts.join(" ")} : {}),
  };
}

function drawing(state, silhouette, prefix, prune = false) {
  const {options, resolved, frame, geometry} = state;
  const id = value => prefix + value;
  const clipId = id("silhouette-clip");
  const clip = "url(#" + clipId + ")";
  const groups = [
    element("title", {id: id("anatomy-title")}, state.title),
    element("desc", {}, state.description),
    element("defs", {}, [
      element("path", {id: id("silhouette-shape"), d: silhouette, "fill-rule": "evenodd",
        "clip-rule": "evenodd"}),
      element("clipPath", {id: clipId}, [element("use", {href: "#" + id("silhouette-shape")})]),
    ]),
    element("use", {
      id: id("silhouette"), "data-anatomy-id": "silhouette", href: "#" + id("silhouette-shape"),
      fill: options.styling.silhouette,
    }),
  ];

  const inactiveGhost = options.styling.inactive ?? "#66879f";
  const [x, y, width, height] = frame.values;
  function inFrame(box) {
    return box[0] <= x + width + 8 && box[2] >= x - 8 &&
      box[1] <= y + height + 8 && box[3] >= y - 8;
  }

  function muscle(group, path, layer) {
    const instance = layer === null ? group : "ghost-" + layer + "-" + group;
    const fill = resolved.fills.get(group) ?? (layer === null ? "none" : inactiveGhost);
    const values = {id: id(instance), "data-anatomy-id": group, fill};
    if (layer !== null) {
      values.opacity = coord(resolved.ghostOpacities.get(group));
      values["data-anatomy-layer"] = "ghost";
      values.stroke = fill;
      values["stroke-width"] = coord(frame.unitsPerPixel);
      values["stroke-linejoin"] = "round";
    }
    return element("g", values, [
      element("path", {id: id(instance + "-shape"), "data-muscle-id": group,
        d: path, "fill-rule": "evenodd"}),
    ]);
  }

  const panels = geometry.base.filter(([name, path, bounds]) =>
    path && (!prune || (resolved.fills.get(name) && inFrame(bounds))));
  const visible = panels.filter(([name]) => resolved.fills.get(name));
  groups.push(element("g", {id: id("muscles"), "clip-path": clip},
    panels.map(([name, path]) => muscle(name, path, null))));

  if (options.styling.gap && visible.length) {
    const width = options.styling.gap * frame.unitsPerPixel;
    groups.push(element("g", {
      id: id("gaps"), fill: "none", stroke: options.styling.silhouette,
      "stroke-linecap": "round", "stroke-linejoin": "round", "clip-path": clip,
      "aria-hidden": "true", "pointer-events": "none",
    }, visible.map(([name, , , limit]) => element("use", {
      id: id("gap-" + name), href: "#" + id(name + "-shape"),
      "stroke-width": coord(Math.min(limit, width)),
    }))));
  }

  for (const [layer, shapes] of geometry.overlays.entries()) {
    groups.push(element("g", {
      id: id("overlay-" + layer), "clip-path": clip, "pointer-events": "none",
    }, shapes.filter(([, , bounds]) => !prune || inFrame(bounds))
      .map(([id, path]) => muscle(id, path, layer))));
  }
  return groups;
}

function setAttributes(node, desired) {
  for (const attr of Array.from(node.attributes)) {
    if (!Object.hasOwn(desired, attr.name)) node.removeAttribute(attr.name);
  }
  for (const [key, value] of Object.entries(desired)) {
    if (node.getAttribute(key) !== String(value)) node.setAttribute(key, value);
  }
}

function reconcile(parent, children) {
  const available = new Map(Array.from(parent.children).map(child => [
    child.id || child.localName, child,
  ]));
  let current = parent.firstElementChild;
  for (const description of children) {
    const key = description.attrs.id || description.name;
    let child = available.get(key);
    if (!child) child = parent.ownerDocument.createElementNS(NS, description.name);
    if (current !== child) parent.insertBefore(child, current);
    current = child.nextElementSibling;
    available.delete(key);
    setAttributes(child, description.attrs);
    if (typeof description.children === "string") {
      if (child.textContent !== description.children) child.textContent = description.children;
    } else if (description.children) {
      reconcile(child, description.children);
    }
  }
  for (const rest of available.values()) rest.remove();
}

function gridScale(view) {
  if (!view || ![1, 2].includes(view.version)) throw new TypeError("Unsupported anatomy view format");
  if (view.version === 1) return 100;
  const sampling = view.precision;
  if (view.kind !== "anatomy-view" || sampling?.encoding !== "grid-varint-base64" ||
      !Number.isInteger(sampling.samples_per_unit) || sampling.samples_per_unit < 1 ||
      !Array.isArray(sampling.grid_size) || sampling.grid_size.length !== 2 ||
      sampling.grid_size.some(size => !Number.isSafeInteger(size) || size < 1) ||
      !(sampling.metres_per_sample > 0) || !Number.isFinite(sampling.metres_per_sample)) {
    throw new TypeError("Invalid anatomy view sampling precision");
  }
  return sampling.samples_per_unit;
}

/** Decode version 2 contours as native grid integers or as display coordinates. */
export function decodeContours(view, {grid = false} = {}) {
  const scale = gridScale(view);
  if (grid && view.version !== 2) throw new TypeError("Native grid coordinates require version 2 data");
  return unpackEdges(view.edges, grid ? 1 : scale);
}

export function createView(data) {
  const records = decodeContours(data);
  validate(data, records);
  // Saved projections from these two GLBs may predate the compiler's repair.
  // The labels and selectors already used the correct anatomical vocabulary.
  const view = !data.about.mesh_bindings && LEGACY_TRAPEZIUS_ATLASES.has(data.about.sha256) ? {
    ...data,
    about: {...data.about, mesh_bindings: TRAPEZIUS_BINDINGS},
    ids: data.ids.map(id => Object.hasOwn(TRAPEZIUS_BINDINGS, id) ? TRAPEZIUS_BINDINGS[id] : id),
  } : data;
  const rawStacks = view.stacks.map(stack => stack.map(id => view.ids[id]));
  function projection(raw, edges, faceBounds, regionBox) {
    const rectus = view.version === 2 ? exposeRectus(raw, view.about) : raw;
    const pectoral = exposePectoralOrigin(raw, view.about);
    return {raw, rectus, pectoral, edges, faceBounds, regionBox,
      dissection: view.version === 2 ? exposeRectus(pectoral, view.about) : pectoral,
      outline: raw.map(stack => stack.length ? "silhouette" : null)};
  }

  const inProjection = new Set(rawStacks.flat());
  const drawableIds = Object.freeze(view.ids.slice(2).filter(id => inProjection.has(id)).sort());
  const full = projection(rawStacks, indexEdges(records), view.bounds);
  let regionalEdges;
  let isolated;
  let currentParts;

  function isolatedProjection(parts) {
    const key = parts.join(" ");
    if (isolated && currentParts === key) return isolated;
    const {regional, ids} = view;
    if (!regionalEdges) {
      if (!Array.isArray(regional.parts) || new Set(regional.parts).size !== BODY_PARTS.length ||
          regional.parts.length !== BODY_PARTS.length || !regional.parts.every(part => BODY_PARTS.includes(part))) {
        throw new TypeError("Invalid regional anatomy parts");
      }
      const edges = unpackEdges(regional.edges, gridScale(view));
      validateGraph(regional.stacks, regional.bounds, edges, id =>
        id > 0 && id < ids.length * regional.parts.length && id % ids.length > 0);
      regionalEdges = indexEdges(edges);
    }
    const {stacks, bounds} = restrictProjection(view, parts);
    isolated = projection(stacks, regionalEdges, regional.bounds, bounds);
    currentParts = key;
    return isolated;
  }
  const title = describe(view.about);
  const description = "Flat-vector anatomy. Atlas status: " + view.about.atlas_status +
    ". Abdominal subdivisions: " + view.about.abdominal_status + ". " +
    (view.about.cutaway ? "Regional cutaway with selected muscles and bony landmarks. " : "") + view.about.credit;
  let previous;
  let silhouetteCache;

  function prepare(config) {
    const options = configuration(config, view);
    const resolved = resolve(view.taxonomy, options);
    const parts = isolationParts(view, resolved, options);
    const partKey = parts ? parts.join(" ") : null;
    const active = parts ? isolatedProjection(parts) : full;
    const {rounding, pathPrecision, exposeRectus: abdomen, exposePectoralOrigin: pectoral} = options.styling;
    const stacks = pectoral ? (abdomen ? active.dissection : active.pectoral) : (abdomen ? active.rectus : active.raw);
    const occluders = findOccluders(stacks, resolved.deep, resolved.covers);
    const identity = JSON.stringify([
      [...resolved.display.values()], [...occluders].sort(), occluders.size ? options.mode : "",
      abdomen, pectoral, rounding, pathPrecision, partKey,
    ]);
    if (previous?.identity !== identity) {
      const regions = classify(stacks, resolved.display, occluders, options.mode);
      previous = {identity, regions, geometry: assemble(active.edges, regions, rounding, pathPrecision)};
    }
    if (silhouetteCache?.rounding !== rounding || silhouetteCache?.pathPrecision !== pathPrecision ||
        silhouetteCache?.partKey !== partKey) {
      const path = pathsFor(active.edges, active.outline, rounding, pathPrecision)[0]?.[1] ?? "";
      if (!path && !parts) throw new TypeError("Anatomy view contains no body silhouette");
      silhouetteCache = {rounding, pathPrecision, partKey, path};
    }
    const frame = viewport(view, previous.regions, resolved, options, active.regionBox, active.faceBounds);
    return {frame, options, resolved, parts, geometry: previous.geometry, title, description,
      silhouette: silhouetteCache.path};
  }

  function serialize(state) {
    const contents = drawing(state, state.silhouette, "", state.options.styling.optimize);
    contents.splice(2, 0, element("metadata", {id: "anatomy-attribution"},
      embedded({version: view.version, ...view.about, precision: view.precision})));
    return markup(element("svg", {xmlns: NS, ...rootAttributes(state)}, contents),
      state.options.styling.optimize) + "\n";
  }

  const freezeMembers = map => Object.freeze(Object.fromEntries(Object.entries(map)
    .map(([id, members]) => [id, Object.freeze([...members])])));
  const catalog = Object.freeze({
    leaves: Object.freeze(view.taxonomy.leaves.map(leaf => Object.freeze({...leaf}))),
    selectors: freezeMembers(view.taxonomy.selectors),
    groups: freezeMembers(view.taxonomy.groups),
    covers: freezeMembers(view.taxonomy.covers),
    default_united: Object.freeze([...view.taxonomy.default_united]),
  });
  return Object.freeze({
    about: Object.freeze({...view.about}),
    catalog,
    leaves: catalog.leaves,
    drawableIds,
    groups: Object.freeze(Object.keys(catalog.groups).sort()),
    ids: Object.freeze(Object.keys(view.taxonomy.selectors).sort()),
    supportsIsolation: Boolean(view.regional),
    precision: view.precision ? Object.freeze({...view.precision, grid_size: Object.freeze(
      [...view.precision.grid_size])}) : undefined,
    render(config) {
      return serialize(prepare(config));
    },
    drawing(config, {prefix = "anatomy-" + (++sequence) + "-", react = false} = {}) {
      if (typeof prefix !== "string" || !/^[A-Za-z0-9_-]+$/.test(prefix)) {
        throw new TypeError("Expected a nonempty SVG ID prefix using letters, digits, _ or -");
      }
      const state = prepare(config);
      const svg = element("svg", {xmlns: NS, ...rootAttributes(state)},
        drawing(state, state.silhouette, prefix, state.options.styling.optimize));
      return react ? reactAttributes(svg) : svg;
    },
    mount(container, config) {
      if (!container?.ownerDocument || typeof container.append !== "function") {
        throw new TypeError("mount expects a browser DOM container");
      }
      const doc = container.ownerDocument;
      let prefix;
      do prefix = "anatomy-" + (++sequence) + "-";
      while (doc.getElementById(prefix + "silhouette"));
      const svg = doc.createElementNS(NS, "svg");
      let state;

      function update(nextConfig) {
        const next = prepare(nextConfig);
        setAttributes(svg, rootAttributes(next));
        reconcile(svg, drawing(next, next.silhouette, prefix));
        state = next;
        return svg;
      }

      update(config);
      container.append(svg);
      return Object.freeze({svg, update, toSVG: () => serialize(state), destroy: () => svg.remove()});
    },
  });
}

/** Parse JSON projection text, with compatibility for version 1 canonical SVGs. */
export function parseView(text) {
  if (typeof text !== "string") throw new TypeError("Expected anatomy projection text");
  if (text.trimStart().startsWith("{")) return createView(JSON.parse(text));
  const match = VIEW_METADATA.exec(text);
  if (!match) throw new TypeError("Expected anatomy JSON or an SVG with canonical anatomy-view metadata");
  return createView(JSON.parse(match[1]));
}
