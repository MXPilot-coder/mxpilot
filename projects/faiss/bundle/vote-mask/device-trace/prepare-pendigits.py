"""Freeze the reviewer-selected Pendigits rows and the integer L2 oracle."""

import argparse
import csv
import hashlib
import json
from pathlib import Path

import numpy as np


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def features(file, expected_rows):
    with file.open(encoding="ascii", newline="") as stream:
        data = np.array([[int(value) for value in row] for row in csv.reader(stream)], dtype=np.int64)
    if data.shape != (expected_rows, 17) or np.any(data[:, :16] < 0) or np.any(data[:, :16] > 100):
        raise ValueError(f"Unexpected values or shape in {file}")
    if np.any(data[:, -1] < 0) or np.any(data[:, -1] > 9):
        raise ValueError(f"Unexpected labels in {file}")
    return data[:, :16]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("train", type=Path)
    parser.add_argument("test", type=Path)
    parser.add_argument("review", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    review = json.loads(args.review.read_text(encoding="utf-8"))
    selection = review["position_selection"]
    if (
        selection["formula"] != "position(i) = (17 + 37*i) % 3498, for i = 0,...,512"
        or selection["count"] != 513 or review["ks"] != [1, 32, 33]
        or review["batch_sizes"]["requested"] != [256, 513]
    ):
        raise ValueError("Unexpected reviewer plan")

    database = features(args.train, 7494)
    tests = features(args.test, 3498)
    positions = [(17 + 37 * index) % 3498 for index in range(513)]
    if len(set(positions)) != 513 or positions[-1] != selection["last_position"]:
        raise ValueError("Reviewer selection did not reconstruct")
    queries = tests[positions]
    norms = np.einsum("ij,ij->i", queries, queries)
    cases = sorted(set(selection["representative_records"]["fixed_query_ordinals"]) | {
        int(norms.argmin()), int(norms.argmax()),
        int((queries == 0).sum(axis=1).argmax()), int((queries == 100).sum(axis=1).argmax()),
    })

    args.out.mkdir()
    matrices = {"database.csv": database, "queries.csv": queries}
    for name, matrix in matrices.items():
        # Retain the byte representation used when the reviewer fixture was frozen.
        with (args.out / name).open("w", encoding="ascii", newline="\r\n") as stream:
            np.savetxt(stream, matrix, fmt="%d", delimiter=",", newline="\n")
    oracle = args.out / "integer-oracle.csv"
    with oracle.open("w", encoding="ascii", newline="") as stream:
        rows = csv.writer(stream, lineterminator="\n")
        rows.writerow(["ordinal", "test_row", "rank", "id", "squared_l2"])
        for ordinal, query in enumerate(queries):
            delta = database - query
            distances = np.einsum("ij,ij->i", delta, delta)
            winners = np.argsort(distances, kind="stable")[:33]
            for rank, index in enumerate(winners):
                rows.writerow([ordinal, positions[ordinal], rank, int(index), int(distances[index])])

    manifest = {
        "task_id": "faiss-c500-20261203",
        "review_run_id": "faiss-holdout-design-20261203-01",
        "source_files": {
            args.train.name: digest(args.train),
            args.test.name: digest(args.test),
            args.review.name: digest(args.review),
        },
        "selected_positions": positions,
        "representative_ordinals": cases,
        "ks": review["ks"],
        "batches": review["batch_sizes"]["actual_batches"],
        "out_sha256": {name: digest(args.out / name) for name in (*matrices, oracle.name)},
    }
    (args.out / "fixture.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
