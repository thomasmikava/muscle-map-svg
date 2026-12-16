import json
import math
from pathlib import Path

import numpy as np
from numba import njit

VIEW_PRESETS = {preset["id"]: preset for preset in json.loads(
    Path(__file__).with_name("assets").joinpath("view-presets.json").read_text())}
PRESETS = {name: (preset["yaw"], preset["pitch"]) for name, preset in VIEW_PRESETS.items()}
FRAMES = ("full_body", "upper_body", "torso", "arm_left", "arm_right", "legs")


def camera_basis(yaw, pitch):
    if not np.isfinite([yaw, pitch]).all() or not 0 <= yaw <= 360 or not -90 <= pitch <= 90:
        raise ValueError("yaw must be in [0, 360] and pitch in [-90, 90]")
    yaw = math.radians(yaw % 360)
    pitch = math.radians(pitch or 0)
    sy, cy = math.sin(yaw), math.cos(yaw)
    sp, cp = math.sin(pitch), math.cos(pitch)
    basis = np.array([[cy, sy * sp, sy * cp], [0, -cp, sp], [-sy, cy * sp, cy * cp]])
    basis[np.abs(basis) < 1e-12] = 0
    return basis


@njit(cache=True)
def rasterize(points, depths):
    """Write the nearest triangle depth to a cropped orthographic plane."""
    height, width = depths.shape
    for triangle in points:
        x0, y0, z0 = triangle[0]
        x1, y1, z1 = triangle[1]
        x2, y2, z2 = triangle[2]
        vx1, vy1 = x1 - x0, y1 - y0
        vx2, vy2 = x2 - x0, y2 - y0
        area = vx1 * vy2 - vy1 * vx2
        if abs(area) < 1e-10:
            continue
        left = max(0, int(math.ceil(min(x0, x1, x2) - 0.5)))
        right = min(width - 1, int(math.floor(max(x0, x1, x2) - 0.5)))
        top = max(0, int(math.ceil(min(y0, y1, y2) - 0.5)))
        bottom = min(height - 1, int(math.floor(max(y0, y1, y2) - 0.5)))
        for row in range(top, bottom + 1):
            dy = row + 0.5 - y0
            for column in range(left, right + 1):
                dx = column + 0.5 - x0
                u = (dx * vy2 - dy * vx2) / area
                v = (vx1 * dy - vy1 * dx) / area
                if u >= -1e-7 and v >= -1e-7 and u + v <= 1.0000001:
                    value = z0 + u * (z1 - z0) + v * (z2 - z0)
                    if value > depths[row, column]:
                        depths[row, column] = value


@njit(cache=True)
def terminal_layer(surface, depths, owners, owner, x, y):
    for row in range(surface.shape[0]):
        for col in range(surface.shape[1]):
            new = surface[row, col]
            if not np.isfinite(new):
                continue
            old = depths[y + row, x + col]
            if new > old or (new == old and owner < owners[y + row, x + col]):
                depths[y + row, x + col] = new
                owners[y + row, x + col] = owner


@njit(cache=True)
def overlay_layer(surface, terminal, depths, owners, owner, x, y):
    crowded = False
    for row in range(surface.shape[0]):
        for col in range(surface.shape[1]):
            value = surface[row, col]
            i, j = y + row, x + col
            if not np.isfinite(value) or value <= terminal[i, j]:
                continue
            for slot in range(owners.shape[2]):
                prev = depths[i, j, slot]
                if value > prev or (value == prev and owner < owners[i, j, slot]):
                    value, depths[i, j, slot] = prev, value
                    old_owner = owners[i, j, slot]
                    owners[i, j, slot] = owner
                    owner_at_pixel = old_owner
                    for next_slot in range(slot + 1, owners.shape[2]):
                        value, depths[i, j, next_slot] = depths[i, j, next_slot], value
                        old_owner = owners[i, j, next_slot]
                        owners[i, j, next_slot] = owner_at_pixel
                        owner_at_pixel = old_owner
                        if owner_at_pixel == 0:
                            break
                    crowded |= owner_at_pixel != 0
                    break
            else:
                crowded = True
    return crowded


@njit(cache=True)
def append_terminals(stacks, terminal):
    for row in range(stacks.shape[0]):
        for col in range(stacks.shape[1]):
            for slot in range(stacks.shape[2]):
                if stacks[row, col, slot] == 0:
                    stacks[row, col, slot] = terminal[row, col]
                    break


@njit(cache=True)
def depth_cracks(depths, radius, minimum_drop):
    """Find deep slits bracketed by much closer surfaces on the same scanline."""
    height, width = depths.shape
    cracks = np.zeros(depths.shape, dtype=np.bool_)
    for row in range(radius, height - radius):
        for col in range(radius, width - radius):
            depth = depths[row, col]
            if not np.isfinite(depth):
                continue
            threshold = depth + minimum_drop
            for dy, dx in ((0, 1), (1, 0), (1, 1), (1, -1)):
                # Background cannot bracket a slit. Shorter diagonal rays
                # keep the search window comparable in all four directions.
                reach = max(1, int(radius * .707)) if dy and dx else radius
                for distance in range(1, reach + 1):
                    near = depths[row + dy * distance, col + dx * distance]
                    if not np.isfinite(near):
                        break
                    if near > threshold:
                        for offset in range(1, reach + 1):
                            far = depths[row - dy * offset, col - dx * offset]
                            if not np.isfinite(far):
                                break
                            if far > threshold:
                                cracks[row, col] = True
                                break
                        break
                if cracks[row, col]:
                    break
    return cracks


def clip_at_y(polygon, height, above):
    points = []
    for start, end in zip(polygon, polygon[1:] + polygon[:1]):
        start_in = start[1] >= height if above else start[1] <= height
        end_in = end[1] >= height if above else end[1] <= height
        if start_in:
            points.append(start)
        if start_in != end_in:
            points.append(start + (end - start) * ((height - start[1]) / (end[1] - start[1])))
    return points


def split_rectus(mesh, bands, landmarks):
    low, high = float(mesh[:, :, 1].min()), float(mesh[:, :, 1].max())
    if landmarks and not all(low < value < high for value in landmarks):
        raise ValueError("Rectus landmarks must lie within the corresponding mesh in world Y metres")
    cuts = [high, *(landmarks or np.linspace(high, low, bands + 1)[1:-1]), low]
    for top, bottom in zip(cuts, cuts[1:]):
        triangles = []
        for triangle in mesh:
            if triangle[:, 1].max() < bottom or triangle[:, 1].min() > top:
                continue
            polygon = clip_at_y(list(triangle), top, False)
            if polygon:
                polygon = clip_at_y(polygon, bottom, True)
            triangles.extend([polygon[0], p, q] for p, q in zip(polygon[1:], polygon[2:]))
        if not triangles:
            raise ValueError("Empty rectus segment")
        yield np.asarray(triangles)


def frame_bounds(projected, leaves, head, feet, all_points, scale):
    def muscle_points(regions, side=None):
        return [projected[key] for key, row in leaves.items()
                if row["region"] in regions and (side is None or row["side"] == side)]

    def bounds(parts):
        joined = np.concatenate([p.reshape(-1, 3) for p in parts])
        minimum = joined[:, :2].min(axis=0) / scale
        maximum = joined[:, :2].max(axis=0) / scale
        return [round(float(x), 3) for x in (*minimum, *maximum)]

    def arm_with_hand(side):
        points = muscle_points(arm, side)
        skin = projected.get(f"hand_skin_{side}")
        return points if skin is None else points + [skin]

    full = bounds([all_points])
    arm = {"shoulder", "arms", "forearms"}
    upper = {"chest", "core", "neck", "back", *arm}
    return {
        "full_body": full,
        "upper_body": bounds(muscle_points(upper) + head),
        "torso": bounds(muscle_points({"chest", "core", "back", "shoulder", "hips"})),
        "arm_left": bounds(arm_with_hand("left")),
        "arm_right": bounds(arm_with_hand("right")),
        "legs": bounds(muscle_points({"hips", "thigh", "calves"}) + feet),
    }


def surface_meshes(meshes, atlas, authoring):
    leaves = atlas["leaves"]
    for mesh_id, (triangles, context) in meshes.items():
        if mesh_id in leaves:
            if leaves[mesh_id].get("plate_only"):
                continue
            yield mesh_id, triangles, context
        elif mesh_id in atlas["groups"] and mesh_id.startswith("rectus_abdominis_"):
            side = mesh_id.rsplit("_", 1)[-1]
            segments = sorted(key for key, row in leaves.items() if row.get("sourceId") == mesh_id)
            landmarks = authoring.get("rectus_abdominis", {}).get(side, [])
            for key, segment in zip(segments, split_rectus(triangles, len(segments), landmarks)):
                yield key, segment, None
        elif context == "landmark":
            continue
        elif context is not None:
            yield mesh_id, triangles, context
        else:
            raise ValueError(f"Unrecognized geometry {mesh_id}")


def project(meshes, atlas, authoring, yaw, pitch, samples, *, focus=None):
    basis = camera_basis(yaw, pitch)
    leaves = atlas["leaves"]
    if focus:
        expected = focus["members"] | {"landmarks_" + focus["name"]}
        projected = {key: triangles @ basis for key, (triangles, _) in meshes.items() if key in expected}
    else:
        expected = {key for key, row in leaves.items() if not row.get("plate_only")}
        projected = {key: triangles @ basis for key, triangles, _ in surface_meshes(meshes, atlas, authoring)}
    missing = expected - projected.keys()
    if missing:
        raise ValueError(f"Atlas is missing geometry for {', '.join(sorted(missing))}")

    all_points = np.concatenate(list(projected.values()))
    lower = all_points[:, :, :2].min(axis=(0, 1))
    extent = np.ptp(all_points[:, :, :2], axis=(0, 1))
    scale = samples * 1120 / extent.max()
    pad = 8 * samples
    width, height = np.ceil(extent * scale + 2 * pad).astype(int)
    for coordinates in projected.values():
        coordinates[:, :, :2] = (coordinates[:, :, :2] - lower) * scale + pad
    all_points[:, :, :2] = (all_points[:, :, :2] - lower) * scale + pad
    head = []
    feet = []
    if "head_hands_feet" in projected:
        support = meshes["head_hands_feet"][0]
        top = np.quantile(support[:, :, 1], 0.9)
        if np.any(support[:, :, 1].min(axis=1) >= top):
            head.append(projected["head_hands_feet"][support[:, :, 1].min(axis=1) >= top])
        ground = np.quantile(support[:, :, 1], 0.25)
        foot_mask = support[:, :, 1].max(axis=1) <= ground
        if np.any(foot_mask):
            feet.append(projected["head_hands_feet"][foot_mask])
    if focus:
        low = all_points[:, :, :2].min(axis=(0, 1)) / samples
        high = all_points[:, :, :2].max(axis=(0, 1)) / samples
        box = [round(float(value), 3) for value in (*low, *high)]
        bounds = dict.fromkeys(FRAMES, box)
    else:
        normals = {key: row for key, row in leaves.items() if not row.get("plate_only")}
        bounds = frame_bounds(projected, normals, head, feet, all_points, samples)

    ids = ["", "silhouette", *sorted(leaves)]
    index = {key: value for value, key in enumerate(ids)}
    removable = {cover for covers in atlas["covers"].values() for cover in covers}
    terminal = np.full((height, width), -np.inf, dtype=np.float32)
    owners = np.zeros((height, width), dtype=np.uint16)
    overlays = []
    envelope = np.zeros((height, width), dtype=bool)
    # Preserve the actual foreground order. The presentation can expose the rectus
    # through these fascia meshes without losing their projected visibility.
    removable.update(key for key in leaves if key.startswith((
        "external_oblique_", "internal_oblique_", "transversus_abdominis_",
    )))
    for key, coordinates in projected.items():
        left, top = np.floor(coordinates[:, :, :2].min(axis=(0, 1))).astype(int)
        right, bottom = np.ceil(coordinates[:, :, :2].max(axis=(0, 1))).astype(int) + 1
        local = coordinates.copy()
        local[:, :, :2] -= (left, top)
        surface = np.full((bottom - top, right - left), -np.inf, dtype=np.float32)
        rasterize(local, surface)
        envelope[top:bottom, left:right] |= np.isfinite(surface)
        if key in removable:
            overlays.append((surface, index[key], left, top))
        elif key in leaves:
            terminal_layer(surface, terminal, owners, index[key], left, top)
        elif key in ("skeleton", "head_hands_feet") or meshes[key][1] == "skin":
            terminal_layer(surface, terminal, owners, 1, left, top)

    depth = 4
    while True:
        stacks = np.zeros((height, width, depth + 1), dtype=np.uint16)
        ranked = np.full((height, width, depth), -np.inf, dtype=np.float32)
        crowded = False
        for surface, owner, left, top in overlays:
            crowded |= overlay_layer(surface, terminal, ranked, stacks[:, :, :depth],
                                     owner, left, top)
        if not crowded:
            break
        del ranked
        depth *= 2

    # Close narrow openings between atlas meshes where a muscle far behind
    # the surrounding surface would otherwise show through.
    if not focus:
        nearest = np.maximum(terminal, ranked[:, :, 0])
        cracks = depth_cracks(nearest, max(1, round(.0175 * scale)), .045)
        stacks[cracks] = 0
        owners[cracks] = 1
    owners[(owners == 0) & envelope] = 1
    append_terminals(stacks, owners)
    states, grid = np.unique(stacks.reshape(-1, depth + 1), axis=0, return_inverse=True)
    if np.any(states[0]):
        raise ValueError("Projected view has no background border")
    return grid.reshape(height, width).astype(np.int32), [
        [int(owner) for owner in row if owner] for row in states
    ], ids, bounds, float(scale)
