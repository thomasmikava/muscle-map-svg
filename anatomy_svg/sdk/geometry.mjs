import {panelOutlines} from "./outline.mjs";

export function coord(value, places = 3) {
  return Number(value.toFixed(places)).toString();
}

function curveCommands(curve, places) {
  const scale = 10 ** places;
  const rounded = point => point.map(value => Math.round(value * scale));
  let [x, y] = rounded(curve[0]);
  let prior = "";
  let data = "";
  for (const point of curve.slice(1)) {
    const command = point.length === 2 ? "l" : "c";
    const values = rounded(point);
    const relative = values.map((value, index) =>
      coord((value - (index % 2 === 0 ? x : y)) / scale, places));
    if (command !== prior) {
      data += command;
      prior = command;
    } else if (!relative[0].startsWith("-")) {
      data += " ";
    }
    data += relative.map((value, index) => index && !value.startsWith("-") ? " " + value : value).join("");
    [x, y] = values.slice(-2);
  }
  return data;
}

function extents(points) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const step of points) {
    for (let i = 0; i < step.length; i += 2) {
      bounds[0] = Math.min(bounds[0], step[i]);
      bounds[1] = Math.min(bounds[1], step[i + 1]);
      bounds[2] = Math.max(bounds[2], step[i]);
      bounds[3] = Math.max(bounds[3], step[i + 1]);
    }
  }
  return bounds;
}

function include(bounds, other) {
  bounds[0] = Math.min(bounds[0], other[0]);
  bounds[1] = Math.min(bounds[1], other[1]);
  bounds[2] = Math.max(bounds[2], other[2]);
  bounds[3] = Math.max(bounds[3], other[3]);
}

export function unpackEdges(packed, scale = 100) {
  // Array form is useful for small fixtures and inspection tools.
  if (Array.isArray(packed)) return packed;
  if (typeof packed !== "string") throw new TypeError("Invalid contour encoding");
  const bytes = atob(packed);
  let offset = 0;
  function varint() {
    let value = 0;
    for (let shift = 0; shift <= 28 && offset < bytes.length; shift += 7) {
      const byte = bytes.charCodeAt(offset++);
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new TypeError("Invalid packed contour");
  }
  const count = varint();
  if (count > bytes.length / 8) throw new TypeError("Invalid packed contour count");
  const edges = [];
  for (let at = 0; at < count; at++) {
    const edge = Array.from({length: 7}, varint);
    edge[6] /= 100;
    const points = [];
    const previous = [0, 0];
    const length = varint();
    if (length > bytes.length - offset) throw new TypeError("Truncated packed contour");
    for (let step = 0; step < length; step++) {
      const size = varint();
      if (size !== 2 && size !== 6) throw new TypeError("Invalid packed curve instruction");
      const tuple = [];
      for (let index = 0; index < size; index++) {
        const value = varint();
        const delta = value % 2 === 0 ? value / 2 : -(value + 1) / 2;
        const axis = index % 2;
        previous[axis] += delta;
        tuple.push(previous[axis] / scale);
      }
      points.push(tuple);
    }
    edges.push([...edge, points]);
  }
  if (offset !== bytes.length) throw new TypeError("Unexpected data after packed contours");
  return edges;
}

export function indexEdges(records) {
  return records.map(([from, to, left, right, startDir, endDir, , points]) => {
    const polygon = points.map(step => step.slice(-2));
    const box = extents(points);
    const forward = {
      from, to, startDir, endDir, box, points: polygon,
    };
    const backward = {
      from: to, to: from, startDir: endDir, endDir: startDir, box,
      points: [...polygon].reverse(),
    };
    return {left, right, forward, backward};
  });
}

function rings(oriented, name, rounding, places) {
  const outgoing = new Map();
  for (const edge of oriented) {
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    outgoing.get(edge.from).push(edge);
  }
  const visited = new Set();
  const loops = [];
  for (const first of oriented) {
    if (visited.has(first)) continue;
    let edge = first;
    const points = [];
    while (true) {
      if (visited.has(edge)) throw new TypeError("View contains crossed contour rings");
      visited.add(edge);
      for (const point of edge.points.slice(0, -1)) points.push(point);
      const choices = outgoing.get(edge.to);
      if (!choices?.length) throw new TypeError("View contains an open contour");
      let next;
      let smallestTurn = 5;
      for (const candidate of choices) {
        const turn = (candidate.startDir - edge.endDir + 3) % 4 + 1;
        if (turn < smallestTurn) {
          next = candidate;
          smallestTurn = turn;
        }
      }
      if (next === first) break;
      edge = next;
    }
    loops.push(points);
  }
  const paths = panelOutlines(loops, name, rounding);
  return [paths.map(({outline}) => "M" + outline[0].map(value => coord(value, places)).join(" ") +
    curveCommands(outline, places) + "Z").join(""), Math.max(0, ...paths.map(path => path.width))];
}

export function pathsFor(edges, labels, rounding = 1, places = 3) {
  const groups = new Map();
  function add(id, edge) {
    if (!id) return;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(edge);
  }
  for (const {left, right, forward, backward} of edges) {
    const l = labels[left];
    const r = labels[right];
    if (l === r) continue;
    add(l, forward);
    add(r, backward);
  }
  return [...groups].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([id, oriented]) => {
      const bounds = [...oriented[0].box];
      for (const edge of oriented) include(bounds, edge.box);
      const [path, width] = rings(oriented, id, rounding, places);
      return [id, path, bounds, width];
    });
}

function anterior(about) {
  const factor = Math.PI / 180;
  return Math.cos(about.yaw * factor) * Math.cos(about.pitch * factor) > 0.25;
}

// An anterior dissection plate may reflect the external oblique at the
// abdominal pectoral origin. Keep every other occluder in its native order.
export function exposePectoralOrigin(stacks, about) {
  if (!anterior(about)) return stacks;
  return stacks.map(stack => {
    const side = /^external_oblique_(left|right)$/.exec(stack[0]);
    if (!side || stack[1] !== "pectoralis_major_abdominal_" + side[1]) return stack;
    return [stack[1], stack[0], ...stack.slice(2)];
  });
}

export function exposeRectus(stacks, about) {
  if (!anterior(about)) return stacks;
  const fascia = /^(external_oblique|internal_oblique|transversus_abdominis)_(left|right)$/;
  const rectus = /^rectus_abdominis_segment_\d+_(left|right)$/;
  return stacks.map(stack => {
    const firstUncovered = stack.findIndex(id => !fascia.test(id));
    const match = firstUncovered > 0 && rectus.exec(stack[firstUncovered]);
    if (!match || !stack.slice(0, firstUncovered).every(id => id.endsWith("_" + match[1]))) return stack;
    return [stack[firstUncovered], ...stack.slice(0, firstUncovered), ...stack.slice(firstUncovered + 1)];
  });
}

export function findOccluders(stacks, targets, covers) {
  const eligible = new Map([...targets].map(id => [id, new Set(covers.get(id))]));
  const visibleCovers = new Set();
  for (const stack of stacks) {
    for (let index = 1; index < stack.length; index++) {
      const target = stack[index];
      if (!eligible.has(target)) continue;
      const foreground = stack.slice(0, index);
      if (foreground.every(id => eligible.get(target).has(id))) {
        for (const cover of foreground) visibleCovers.add(cover);
      }
    }
  }
  for (const id of targets) visibleCovers.delete(id);
  return visibleCovers;
}

export function classify(stacks, owners, occluders, mode) {
  const base = [];
  const overlays = [];
  for (const stack of stacks) {
    const ghosts = [];
    let solid = null;
    for (const id of stack) {
      if (occluders.has(id)) {
        if (mode === "ghost") ghosts.push(owners.get(id));
        continue;
      }
      solid = owners.get(id) ?? null;
      break;
    }
    base.push(solid);
    const seen = new Set([solid]);
    let layer = 0;
    for (const ghost of ghosts.reverse()) {
      if (!ghost || seen.has(ghost)) continue;
      seen.add(ghost);
      if (!overlays[layer]) overlays[layer] = [];
      overlays[layer++][base.length - 1] = ghost;
    }
  }
  // Sparse arrays have undefined holes, the same label on both sides of any empty edge.
  return {base, overlays};
}

export function assemble(edges, regions, rounding = 1, places = 3) {
  return {
    base: pathsFor(edges, regions.base, rounding, places),
    overlays: regions.overlays.map(labels => pathsFor(edges, labels, rounding, places)),
  };
}

export function viewport(view, regions, resolved, options, regionBox, faceBounds = view.bounds) {
  const defaultBox = regionBox ?? view.frames[options.framing];
  let selected = null;
  if (options.autoFrame) {
    for (const [index, box] of faceBounds.entries()) {
      if (!box) continue;
      const ids = [regions.base[index], ...regions.overlays.map(layer => layer[index])];
      if (!ids.some(id => resolved.active.get(id)?.amount > 0)) continue;
      if (!selected) selected = [...box];
      else {
        selected[0] = Math.min(selected[0], box[0]);
        selected[1] = Math.min(selected[1], box[1]);
        selected[2] = Math.max(selected[2], box[2]);
        selected[3] = Math.max(selected[3], box[3]);
      }
    }
  }
  const [left, top, right, bottom] = selected ?? defaultBox;
  const aspect = options.styling.width / options.styling.height;
  const pad = selected ? 0.13 : 0.055;
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);
  const viewWidth = Math.max(width, height * aspect) * (1 + pad * 2) / options.zoom;
  const viewHeight = viewWidth / aspect;
  return {
    values: [(left + right - viewWidth) / 2, (top + bottom - viewHeight) / 2, viewWidth, viewHeight],
    unitsPerPixel: viewWidth / options.styling.width,
  };
}
