"""Estimate ordinary leaf startup text against a Git baseline, without API calls."""

import argparse
import io
import json
import re
import subprocess
import tomllib
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
BASELINE = "27877d7efb9c54b81215ac3babdda7625046e739"
AGENTS = ".codex/agents"
REFERENCE = re.compile(r"Read (\.agents/skills/[^/]+/references/)(exchange|handoff)\.md\b")


def baseline_files(revision):
    command = ["git", "rev-parse", "--verify", "--end-of-options", revision + "^{commit}"]
    commit = subprocess.check_output(command, cwd=ROOT, text=True).strip()

    # Limit reads to the baseline's public instructions. Never check out files.
    paths = [AGENTS, ".agents/skills/*/references/exchange.md", ".agents/skills/*/references/handoff.md"]
    archive = subprocess.check_output(["git", "archive", "--format=zip", commit, *paths], cwd=ROOT)
    with zipfile.ZipFile(io.BytesIO(archive)) as files:
        data = {path: files.read(path) for path in files.namelist()}

    return commit, data


def current_file(path):
    return (ROOT / path).read_bytes()


def leaf_size(read_bytes, agent):
    source = read_bytes(agent)
    instructions = tomllib.loads(source.decode("utf-8"))["developer_instructions"]
    matches = REFERENCE.findall(instructions)
    if len(matches) != 1:
        raise ValueError(f"Check the ordinary handoff route for {agent}")

    folder, entry = matches[0]
    references = [folder + "handoff.md"]
    if entry == "exchange":
        router = folder + "exchange.md"
        if b"(handoff.md)" not in read_bytes(router):
            raise ValueError(f"Check the routed references in {router}")

        references.append(router)

    size = len(source) + sum(len(read_bytes(name)) for name in references)
    return size


def comparison(before, after):
    return {
        "before_bytes": before,
        "after_bytes": after,
        "reduction_percent": round(100 * (1 - after / before), 2),
    }


def measure(revision):
    commit, baseline = baseline_files(revision)
    leaves = {}
    total_before = 0
    total_after = 0

    for path in sorted((ROOT / AGENTS).glob("*.toml")):
        if path.stem.endswith("_director"):
            continue

        agent = path.relative_to(ROOT).as_posix()
        before = leaf_size(baseline.__getitem__, agent)
        after = leaf_size(current_file, agent)
        leaves[path.stem] = comparison(before, after)
        total_before += before
        total_after += after

    return {
        "baseline": commit,
        "measurement": "UTF-8 bytes for one fresh invocation of each leaf",
        "scope": "Whole TOML plus ordinary handoff references. Excludes directors, shared project instructions, task inputs, optional references and model outputs.",
        "actual_model_usage": None,
        "leaves": leaves,
        "total": comparison(total_before, total_after),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", default=BASELINE, help="Git revision before the direct leaf route")
    args = parser.parse_args()

    print(json.dumps(measure(args.baseline), indent=2))


if __name__ == "__main__":
    main()
