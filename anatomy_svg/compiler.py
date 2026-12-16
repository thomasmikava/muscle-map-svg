import base64
import json
import subprocess
from pathlib import Path

from .atlas import ASSET_DIR, catalog, read_meshes
from .contours import trace
from .hands import replace_hand_surfaces
from .pectoral import restore_pectoral_meshes
from .project import project
from .regions import PARTS, muscle_part, project_regions
from .training import cutaway_members

SDK = Path(__file__).with_name("sdk") / "bridge.mjs"


def run_sdk(command, payload):
    try:
        process = subprocess.run(["node", str(SDK), command], input=json.dumps(payload),
                                 capture_output=True, text=True, encoding="utf-8", check=False)
    except FileNotFoundError as error:
        raise ValueError("Node.js 20+ is required to assemble the standalone SVG") from error
    if process.returncode:
        raise ValueError(process.stderr.strip() or "The SVG assembly failed")
    return process.stdout


def pack_edges(edges):
    buffer = bytearray()

    def varint(value):
        while value > 127:
            buffer.append((value & 127) | 128)
            value >>= 7
        buffer.append(value)

    varint(len(edges))
    for start, end, left, right, forward, reverse, gap, curve in edges:
        for number in (start, end, left, right, forward, reverse, round(gap * 100), len(curve)):
            varint(number)
        previous = [0, 0]
        for points in curve:
            varint(len(points))
            for index, value in enumerate(points):
                axis = index % 2
                current = value
                delta = current - previous[axis]
                varint(delta * 2 if delta >= 0 else -delta * 2 - 1)
                previous[axis] = current
    return base64.b64encode(buffer).decode("ascii")


def compile_view(sex, yaw=0, pitch=0, *, asset_dir=ASSET_DIR, samples=2, cutaway=None):
    """Return losslessly encoded raster contours and visibility for this view."""
    if samples not in (1, 2, 3):
        raise ValueError("samples must be 1, 2 or 3")
    taxonomy, manifest, authoring = catalog(sex, asset_dir)
    meshes, digest = read_meshes(manifest, asset_dir)
    pectoral = restore_pectoral_meshes(meshes, asset_dir, sex, digest)
    hands = replace_hand_surfaces(meshes, taxonomy["leaves"], asset_dir, sex, digest)
    about = {**taxonomy["about"], "sha256": digest, "yaw": yaw % 360, "pitch": pitch or 0}
    if pectoral:
        about["pectoral_reference"] = pectoral
    if hands:
        about["hand_reference"] = hands
    focus = None
    if cutaway:
        members = cutaway_members(cutaway, taxonomy["leaves"])
        taxonomy["covers"].update({key: sorted(members - {key}) for key in sorted(members)})
        focus = {"name": cutaway, "members": members}
        about["cutaway"] = cutaway
    grid, stacks, ids, frames, grid_scale = project(meshes, taxonomy, authoring, yaw, pitch, samples, focus=focus)
    edges, bounds = trace(grid, stacks, samples)
    source_leaves = [{
        "id": key, "layer": "deep" if key in taxonomy["covers"] else row["layer"],
        "side": row["side"], "label": row["label"], "part": muscle_part(row),
        **({"cutaway": row["plate"]} if "plate" in row else {}),
    } for key, row in taxonomy["leaves"].items()]
    view = {
        "kind": "anatomy-view",
        "version": 2,
        "precision": {
            "method": "orthographic-depth-raster",
            "encoding": "grid-varint-base64",
            "samples_per_unit": samples,
            "metres_per_sample": 1 / grid_scale,
            "grid_size": list(reversed(grid.shape)),
            "contour_simplification": "collinear-only",
            "occlusion_repair": "none" if focus else "bracketed-depth-slits",
        },
        "about": about,
        "ids": ids, "stacks": stacks, "edges": pack_edges(edges), "bounds": bounds, "frames": frames,
        "taxonomy": {
            "leaves": source_leaves,
            "groups": taxonomy["groups"], "selectors": taxonomy["selectors"],
            "covers": taxonomy["covers"], "default_united": taxonomy["default_united"],
        },
    }
    if not focus:
        regional_grid, regional_stacks = project_regions(meshes, taxonomy, authoring, ids, yaw, pitch, samples, grid_scale)
        regional_edges, regional_bounds = trace(regional_grid, regional_stacks, samples)
        view["regional"] = {"parts": PARTS, "stacks": regional_stacks, "edges": pack_edges(regional_edges),
                            "bounds": regional_bounds}
    return view
