#!/usr/bin/env python3
"""Regenerate the frozen CTranslate2 holdout from its source vocabulary."""

import hashlib
import argparse
import json
from pathlib import Path
import random
import sys


ROOT = Path(__file__).resolve().parent
PLAN = ROOT / "plan.json"
HOLDOUT = ROOT / "holdout.json"
VOCABULARY = ROOT / "source_vocabulary.txt"


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", type=Path, default=PLAN)
    parser.add_argument("--holdout", type=Path, default=HOLDOUT)
    parser.add_argument("--vocabulary", type=Path, default=VOCABULARY)
    args = parser.parse_args()

    plan = json.loads(args.plan.read_text(encoding="utf-8"))
    holdout = json.loads(args.holdout.read_text(encoding="utf-8"))
    vocabulary_sha256 = sha256(args.vocabulary)
    if vocabulary_sha256 != holdout["source_vocabulary_sha256"]:
        raise SystemExit("source vocabulary SHA-256 does not match holdout.json")

    identity = "|".join([
        "github.com/opennmt/ctranslate2",
        plan["upstream_commit"],
        vocabulary_sha256,
        plan["holdout_generation"]["label"],
    ])
    seed_sha256 = hashlib.sha256(identity.encode("utf-8")).hexdigest()
    if seed_sha256 != holdout["selection_seed_sha256"]:
        raise SystemExit("selection seed SHA-256 does not match holdout.json")

    excluded = {
        token
        for sample in plan["previous_inputs"]
        for token in sample
    }
    eligible = [
        token for token in args.vocabulary.read_text(encoding="utf-8").splitlines()
        if len(token) == 1 and token not in excluded
    ]
    random.Random(int(seed_sha256[:16], 16)).shuffle(eligible)
    selected = [[token] for token in eligible[:len(holdout["prompts"])]]

    result = {
        "schema_version": 1,
        "source_commit": plan["upstream_commit"],
        "source_vocabulary_sha256": vocabulary_sha256,
        "selection_identity": identity,
        "selection_seed_sha256": seed_sha256,
        "seed_integer": int(seed_sha256[:16], 16),
        "eligible_token_count": len(eligible),
        "prompts": selected,
        "matches_frozen_holdout": selected == holdout["prompts"],
    }
    print(json.dumps(result, indent=2, ensure_ascii=True))
    return 0 if result["matches_frozen_holdout"] else 1


if __name__ == "__main__":
    sys.exit(main())
