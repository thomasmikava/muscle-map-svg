"""Reproduce the built-in atlas with the same CLI defaults as custom views."""

import argparse
import json
from pathlib import Path

from anatomy_svg.cli import write_text
from anatomy_svg.compiler import compile_view
from anatomy_svg.project import PRESETS, VIEW_PRESETS


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Compare bytes without writing views")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "views")
    parser.add_argument("--sex", choices=["male", "female"])
    parser.add_argument("--preset", choices=PRESETS)
    args = parser.parse_args()
    if not args.check:
        args.output.mkdir(parents=True, exist_ok=True)
    mismatches = []
    for sex in ([args.sex] if args.sex else ["male", "female"]):
        for name in ([args.preset] if args.preset else PRESETS):
            path = args.output / f"{sex}-{name}.json"
            print(path.name, flush=True)
            cutaway = name if VIEW_PRESETS[name].get("cutaway") else None
            view = compile_view(sex, *PRESETS[name], cutaway=cutaway)
            encoded = json.dumps(view, separators=(",", ":")) + "\n"
            if args.check:
                if not path.exists() or path.read_bytes() != encoded.encode("utf-8"):
                    mismatches.append(path.name)
            else:
                write_text(path, encoded)
    if mismatches:
        raise SystemExit("Missing or different projection files: " + ", ".join(mismatches))


if __name__ == "__main__":
    main()
