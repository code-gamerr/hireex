"""Build a deterministic source ZIP from the reviewed checkout, without running the plugin."""

from __future__ import annotations

import argparse
import hashlib
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZipInfo


def review_archive(checkout: Path) -> bytes:
    root = checkout.resolve(strict=True)
    plugin = root / "plugins/hireex-review"
    files = {
        "LICENSE": root / "LICENSE",
        "NOTICE": root / "NOTICE",
        "plugin.json": plugin / "plugin.json",
        "mcp.json": plugin / "mcp.json",
        "skills/review-jobs/SKILL.md": plugin / "skills/review-jobs/SKILL.md",
    }
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        for name, source in sorted(files.items()):
            # Reject links anywhere under the checkout, including parent directories.
            if source.resolve(strict=True) != source or not source.is_file():
                raise ValueError(f"expected a regular file without links for {name}")
            entry = ZipInfo(name)  # Fixed 1980 timestamp and uncompressed storage.
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, source.read_bytes())
    return output.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="new ZIP file")
    destination = parser.parse_args().output
    data = review_archive(Path(__file__).resolve().parents[1])
    with destination.open("xb") as stream:
        stream.write(data)
    print(f"{hashlib.sha256(data).hexdigest()}  {destination}")
