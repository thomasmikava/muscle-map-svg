import argparse
import json
import os
import sys
import tempfile
from pathlib import Path

from .atlas import ASSET_DIR, catalog
from .compiler import compile_view, run_sdk
from .project import PRESETS, VIEW_PRESETS


def write_text(destination, text):
    if destination == "-":
        sys.stdout.write(text)
        return
    path = Path(destination)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                     prefix=f".{path.name}-", delete=False) as output:
        temporary = Path(output.name)
        try:
            output.write(text)
            output.close()
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def compile_command(args):
    yaw, pitch = PRESETS[args.preset] if args.preset else (args.yaw or 0, args.pitch or 0)
    if args.preset and args.pitch is not None:
        raise ValueError("Use a preset or explicit camera angles")
    cutaway = args.preset if VIEW_PRESETS.get(args.preset, {}).get("cutaway") else None
    data = compile_view(args.sex, yaw, pitch, asset_dir=args.asset_dir, samples=args.samples, cutaway=cutaway)
    write_text(args.output, json.dumps(data, separators=(",", ":")) + "\n")


def render_command(args):
    path = Path(args.configuration)
    if path.suffix.lower() in (".yaml", ".yml"):
        import yaml

        try:
            config = yaml.safe_load(path.read_text(encoding="utf-8"))
        except yaml.YAMLError as error:
            raise ValueError(f"Invalid YAML in {path}: {error}") from error
    else:
        config = json.loads(path.read_text(encoding="utf-8"))
    view = Path(args.view).read_text(encoding="utf-8")
    write_text(args.output, run_sdk("render", {"view": view, "config": config}))


def main(argv=None):
    parser = argparse.ArgumentParser(prog="muscle-map-svg")
    commands = parser.add_subparsers(dest="command", required=True)
    compile_parser = commands.add_parser("compile", help="Build reusable projection data as JSON")
    compile_parser.add_argument("--sex", choices=("male", "female"), required=True)
    angle = compile_parser.add_mutually_exclusive_group()
    angle.add_argument("--preset", choices=PRESETS)
    angle.add_argument("--yaw", type=float)
    compile_parser.add_argument("--pitch", type=float)
    compile_parser.add_argument("--samples", type=int, choices=(1, 2, 3), default=2,
                                help="Projection samples per SVG coordinate")
    compile_parser.add_argument("--asset-dir", type=Path, default=ASSET_DIR)
    compile_parser.add_argument("-o", "--output", required=True)
    compile_parser.set_defaults(run=compile_command)
    catalog_parser = commands.add_parser("catalog", help="List stable IDs and source provenance")
    catalog_parser.add_argument("--sex", choices=("male", "female"), required=True)
    catalog_parser.add_argument("--asset-dir", type=Path, default=ASSET_DIR)
    catalog_parser.set_defaults(run=lambda args: print(json.dumps(
        catalog(args.sex, args.asset_dir)[0], indent=2)))
    render_parser = commands.add_parser("render", help="Render an SVG from projection data and JSON/YAML settings")
    render_parser.add_argument("configuration")
    render_parser.add_argument("--view", required=True)
    render_parser.add_argument("-o", "--output", required=True)
    render_parser.set_defaults(run=render_command)
    args = parser.parse_args(argv)
    try:
        args.run(args)
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"muscle-map-svg: {error}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
