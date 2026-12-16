const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

function signedArea(points) {
  return points.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    return sum + x * nextY - y * nextX;
  }, 0) / 2;
}

function resample(points, spacing) {
  const loop = [...points, points[0]];
  const distances = [0];
  for (let i = 1; i < loop.length; i++) {
    distances.push(distances[i - 1] + distance(loop[i - 1], loop[i]));
  }
  const perimeter = distances.at(-1);
  const count = Math.max(4, Math.ceil(perimeter / spacing));
  let edge = 1;
  return Array.from({length: count}, (_, index) => {
    const at = perimeter * index / count;
    while (distances[edge] <= at && edge < loop.length - 1) edge++;
    const base = loop[edge - 1];
    const extent = distances[edge] - distances[edge - 1];
    const fraction = extent ? (at - distances[edge - 1]) / extent : 0;
    return base.map((value, axis) => value + (loop[edge][axis] - value) * fraction);
  });
}

function soften(points, strength) {
  const radius = Math.min(Math.floor((points.length - 1) / 2), Math.ceil(strength * 2));
  const weights = Array.from({length: radius * 2 + 1}, (_, index) =>
    Math.exp(-((index - radius) ** 2) / (2 * strength ** 2)));
  const weight = weights.reduce((sum, x) => sum + x, 0);
  return points.map((_, i) => {
    const xy = [0, 0];
    for (let offset = -radius; offset <= radius; offset++) {
      const point = points[(i + offset + points.length) % points.length];
      const ratio = weights[offset + radius] / weight;
      xy[0] += point[0] * ratio;
      xy[1] += point[1] * ratio;
    }
    return xy;
  });
}

function simplify(points, tolerance) {
  const loop = [...points, points[0]];
  const halfway = points.length >> 1;
  const ranges = [[0, halfway], [halfway, points.length]];
  const keep = new Set([0, halfway]);
  while (ranges.length) {
    const [start, end] = ranges.pop();
    const [x, y] = loop[start];
    const dx = loop[end][0] - x;
    const dy = loop[end][1] - y;
    const length2 = dx * dx + dy * dy;
    let worst = tolerance ** 2;
    let split = 0;
    for (let i = start + 1; i < end; i++) {
      const px = loop[i][0] - x;
      const py = loop[i][1] - y;
      const t = length2 ? Math.min(1, Math.max(0, (px * dx + py * dy) / length2)) : 0;
      const error = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (error > worst) {
        split = i;
        worst = error;
      }
    }
    if (split) {
      keep.add(split);
      ranges.push([start, split], [split, end]);
    }
  }
  return keep.size >= 4 ? [...keep].sort((a, b) => a - b).map(i => loop[i]) : points;
}

function control(anchor, from, to, limit) {
  const length = distance(from, to);
  const factor = length ? Math.min(1 / 6, limit / length) : 0;
  return anchor.map((value, axis) => value + (to[axis] - from[axis]) * factor);
}

function closedCurve(points) {
  return [points[0], ...points.map((start, i) => {
    const end = points[(i + 1) % points.length];
    const before = points[(i + points.length - 1) % points.length];
    const after = points[(i + 2) % points.length];
    const limit = distance(start, end) * 0.35;
    return [...control(start, before, end, limit), ...control(end, after, start, limit), ...end];
  })];
}

export function panelOutlines(loops, name, rounding) {
  const silhouette = name === "silhouette";
  const abdomen = name.startsWith("rectus_abdominis_segment_");
  const windingAreas = loops.map(signedArea);
  const areas = windingAreas.map(Math.abs);
  const primary = Math.max(...areas);
  const minimum = rounding * (silhouette ? Math.min(primary, 44) : Math.max(4, Math.min(105, primary * 0.018)));
  const output = [];
  for (const [index, loop] of loops.entries()) {
    const area = areas[index];
    // Positive winding is an enclosed hole. Close narrow seams between
    // skin, tendons and bone in the silhouette at every rounding level.
    if (silhouette && windingAreas[index] > 0 && area <= 320) continue;
    if ((area < minimum && area !== primary) || !area) continue;
    let outline = [...loop, loop[0]];
    if (rounding > 0) {
      const small = area < 90;
      const points = resample(loop, small ? 0.85 : abdomen ? 2.5 : 1.65);
      const strength = small ? 1 : abdomen ? 3.1 : silhouette ? 2.45 : 1.85;
      const smoothed = soften(points, rounding * strength);
      outline = closedCurve(simplify(smoothed, rounding * (small ? 0.15 : 0.45)));
    }
    const perimeter = loop.reduce((sum, point, i) => sum + distance(point, loop[(i + 1) % loop.length]), 0);
    output.push({outline, width: perimeter ? 1.05 * area / perimeter : 0});
  }
  return output;
}
