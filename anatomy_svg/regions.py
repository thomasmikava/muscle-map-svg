"""Project independently removable body parts in their original depth order."""

import numpy as np
from numba import njit

from .hands import cut_at_wrist as clip_at_height
from .project import camera_basis, depth_cracks, overlay_layer, rasterize, surface_meshes, terminal_layer


PARTS = ("head", "torso", "arm_left", "arm_right", "hips", "leg_left", "leg_right", "foot_left", "foot_right")
ARM_MUSCLES = {"arms", "forearms"}
LEG_MUSCLES = {"thigh", "calves", "foot"}
ANKLE_CUT = .053
THIGH_CUT = .493
HEAD_CUT = .886


def muscle_part(row):
    region, side = row["region"], row["side"]
    if (region in ARM_MUSCLES or row["key"].startswith("deltoid_")) and side in ("left", "right"):
        return "arm_" + side
    if region in LEG_MUSCLES and side in ("left", "right"):
        return ("foot_" if region == "foot" else "leg_") + side
    if region == "hips":
        return "hips"
    return "torso"


def support_parts(key, mesh, height):
    if key.startswith("hand_skin_"):
        yield "arm_" + key.rsplit("_", 1)[1], mesh
        return
    ankle, skull = ANKLE_CUT * height, HEAD_CUT * height
    foot = clip_at_height(mesh, ankle, above=False)
    head = clip_at_height(mesh, skull, above=True)
    rest = clip_at_height(clip_at_height(mesh, ankle, above=True), skull, above=False)
    side = rest[:, :, 0].mean(axis=1) >= 0
    x, y, _ = (rest.mean(axis=1) / height).T
    arms = (np.abs(x) > .22 - .17 * y) & (y < .86)
    legs = ~arms & (y < THIGH_CUT)
    hips = ~arms & ~legs & (y < .552)
    toes_left = foot[:, :, 0].mean(axis=1) >= 0
    yield "head", head
    yield "torso", rest[~(arms | legs | hips)]
    yield "hips", rest[hips]
    yield "arm_left", rest[arms & side]
    yield "arm_right", rest[arms & ~side]
    yield "leg_left", rest[legs & side]
    yield "leg_right", rest[legs & ~side]
    yield "foot_left", foot[toes_left]
    yield "foot_right", foot[~toes_left]


def tagged_meshes(surfaces, leaves, height):
    for key, mesh, context in surfaces:
        row = leaves.get(key)
        if row is None:
            solid = key in {"skeleton", "head_hands_feet"} or context == "skin"
            for part, piece in support_parts(key, mesh, height):
                if len(piece):
                    yield part, key, piece, solid
            continue
        part = muscle_part(row)
        if row["region"] == "calves":
            foot = clip_at_height(mesh, ANKLE_CUT * height, above=False)
            if len(foot):
                yield "foot_" + row["side"], key, foot, True
                mesh = clip_at_height(mesh, ANKLE_CUT * height, above=True)
        elif row["region"] == "thigh" and mesh[:, :, 1].max() > THIGH_CUT * height:
            boundary = THIGH_CUT * height
            yield "hips", key, clip_at_height(mesh, boundary, above=True), True
            mesh = clip_at_height(mesh, boundary, above=False)
        elif part == "torso" and mesh[:, :, 1].max() > HEAD_CUT * height:
            head = clip_at_height(mesh, HEAD_CUT * height, above=True)
            if len(head):
                yield "head", key, head, True
                mesh = clip_at_height(mesh, HEAD_CUT * height, above=False)
        if len(mesh):
            yield part, key, mesh, True


@njit(cache=True)
def remove_fragments(mask, min_area):
    """Discard detached mesh fragments smaller than the part's main contours."""
    height, width = mask.shape
    visited = np.zeros(mask.shape, dtype=np.bool_)
    remove = visited.copy()
    queue = np.empty(mask.size, dtype=np.int32)
    for row in range(height):
        for col in range(width):
            if not mask[row, col] or visited[row, col]:
                continue
            visited[row, col] = True
            read, count = 0, 1
            queue[0] = row * width + col
            while read < count:
                y, x = queue[read] // width, queue[read] % width
                read += 1
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        yy, xx = y + dy, x + dx
                        if (0 <= yy < height and 0 <= xx < width and mask[yy, xx]
                                and not visited[yy, xx]):
                            visited[yy, xx] = True
                            queue[count] = yy * width + xx
                            count += 1
            if count < min_area:
                for i in range(count):
                    remove[queue[i] // width, queue[i] % width] = True
    return remove


@njit(cache=True)
def close_ankle_slits(depth, owners, ranks, max_width):
    """Keep a profile ankle seam closed when the leg above it is removed."""
    for row in range(int(depth.shape[0] * .62)):
        previous = -1
        for col in range(depth.shape[1]):
            z = max(depth[row, col], ranks[row, col, 0])
            if not np.isfinite(z):
                continue
            if previous >= 0 and 1 < col - previous <= max_width + 1:
                back = max(depth[row, previous], ranks[row, previous, 0])
                for gap in range(previous + 1, col):
                    depth[row, gap] = min(z, back)
                    owners[row, gap] = 1
            previous = col


def raster_part(entries, removable, indices, scale, samples, close_ankle):
    low = np.min([points[:, :, :2].min(axis=(0, 1)) for _, points, _ in entries], axis=0)
    high = np.max([points[:, :, :2].max(axis=(0, 1)) for _, points, _ in entries], axis=0)
    x, y = np.floor(low).astype(int)
    right, bottom = np.ceil(high).astype(int) + 1
    shape = (bottom - y, right - x)
    terminal = np.full(shape, -np.inf, dtype=np.float32)
    envelope = terminal.copy()
    owners = np.zeros(shape, dtype=np.uint16)
    overlays = []
    for key, points, solid in entries:
        left, top = np.floor(points[:, :, :2].min(axis=(0, 1))).astype(int)
        last, end = np.ceil(points[:, :, :2].max(axis=(0, 1))).astype(int) + 1
        surface = np.full((end - top, last - left), -np.inf, dtype=np.float32)
        points[:, :, :2] -= (left, top)
        rasterize(points, surface)
        dx, dy = left - x, top - y
        if key in removable:
            overlays.append((surface, indices[key], dx, dy))
        elif solid:
            terminal_layer(surface, terminal, owners, indices.get(key, 1), dx, dy)
        else:
            area = envelope[dy:dy + surface.shape[0], dx:dx + surface.shape[1]]
            np.maximum(area, surface, out=area)

    depth = 2
    while True:
        ranks = np.full((*shape, depth), -np.inf, dtype=np.float32)
        tags = np.zeros(ranks.shape, dtype=np.uint16)
        crowded = False
        for surface, owner, dx, dy in overlays:
            crowded |= overlay_layer(surface, terminal, ranks, tags, owner, dx, dy)
        if not crowded:
            break
        depth *= 2
    nearest = np.maximum(terminal, ranks[:, :, 0])
    empty = ~np.isfinite(nearest) & np.isfinite(envelope)
    terminal[empty], owners[empty] = envelope[empty], 1
    cracks = depth_cracks(nearest, max(1, round(.0175 * scale)), .045)
    terminal[cracks], owners[cracks] = nearest[cracks], 1
    tags[cracks] = 0
    if close_ankle:
        close_ankle_slits(terminal, owners, ranks, round(.02 * scale))
    filled = (owners != 0) | (tags[:, :, 0] != 0)
    small = min(round(filled.sum() * .008), 300 * samples ** 2)
    fragments = remove_fragments(filled, small)
    owners[fragments] = 0
    tags[fragments] = 0
    return x, y, terminal, owners, ranks, tags


@njit(cache=True)
def merge_plane(depths, owners, plane, labels, dx, dy, offset):
    for row in range(plane.shape[0]):
        for col in range(plane.shape[1]):
            tag = labels[row, col]
            if tag == 0:
                continue
            at_y, at_x = row + dy, col + dx
            z = plane[row, col]
            for slot in range(depths.shape[2]):
                old_depth, old_tag = depths[at_y, at_x, slot], owners[at_y, at_x, slot]
                if z <= old_depth and (z != old_depth or tag + offset >= old_tag):
                    continue
                for j in range(depths.shape[2] - 1, slot, -1):
                    depths[at_y, at_x, j] = depths[at_y, at_x, j - 1]
                    owners[at_y, at_x, j] = owners[at_y, at_x, j - 1]
                depths[at_y, at_x, slot], owners[at_y, at_x, slot] = z, tag + offset
                break


def project_regions(meshes, atlas, authoring, ids, yaw, pitch, samples, scale):
    surfaces = list(surface_meshes(meshes, atlas, authoring))
    height = max(mesh[:, :, 1].max() for _, mesh, _ in surfaces)
    basis = camera_basis(yaw, pitch)
    side_view = abs(basis[0, 2]) > .7
    projected = {part: [] for part in PARTS}
    for part, key, mesh, solid in tagged_meshes(surfaces, atlas["leaves"], height):
        projected[part].append((key, mesh @ basis, solid))
    clouds = [points for entries in projected.values() for _, points, _ in entries]
    origin = np.min([points[:, :, :2].min(axis=(0, 1)) for points in clouds], axis=0)
    end = np.max([points[:, :, :2].max(axis=(0, 1)) for points in clouds], axis=0)
    pad = 8 * samples
    width, rows = np.ceil((end - origin) * scale + 2 * pad).astype(int)
    indices = {key: index for index, key in enumerate(ids)}
    removable = {key for covers in atlas["covers"].values() for key in covers}
    removable.update(key for key in ids if key.startswith(("external_oblique_", "internal_oblique_", "transversus_abdominis_")))
    counts = np.zeros((rows, width), dtype=np.uint16)
    rasters = []
    for index, part in enumerate(PARTS):
        entries = projected[part]
        if not entries:
            continue
        for _, points, _ in entries:
            points[:, :, :2] = (points[:, :, :2] - origin) * scale + pad
        x, y, terminal, owners, levels, tags = raster_part(
            entries, removable, indices, scale, samples, side_view and part.startswith("foot_"))
        count = (owners != 0) + np.sum(tags != 0, axis=2, dtype=np.uint16)
        counts[y:y + owners.shape[0], x:x + owners.shape[1]] += count
        rasters.append((index * len(ids), x, y, terminal, owners, levels, tags))

    shape = (rows, width, int(counts.max()))
    depths = np.full(shape, -np.inf, dtype=np.float32)
    tags_grid = np.zeros(shape, dtype=np.uint16)
    for offset, x, y, terminal, owners, levels, tags in rasters:
        merge_plane(depths, tags_grid, terminal, owners, x, y, offset)
        for i in range(tags.shape[2]):
            merge_plane(depths, tags_grid, levels[:, :, i], tags[:, :, i], x, y, offset)
    # A bytewise comparison avoids sorting column by column across the grid.
    flattened = tags_grid.reshape(-1, shape[2])
    keys = flattened.view(np.dtype((np.void, flattened.dtype.itemsize * shape[2]))).reshape(-1)
    _, first, grid = np.unique(keys, return_index=True, return_inverse=True)
    states = flattened[first]
    if np.any(states[0]):
        raise ValueError("The regional projection has no background border")
    return grid.reshape(rows, width), [[int(code) for code in state if code] for state in states]
