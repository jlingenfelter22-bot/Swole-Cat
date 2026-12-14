"""Validate the permanent D227 Maven evidence directory; never approve release."""
import hashlib
import importlib.util
import sys
from pathlib import Path

PINS = {
    "candidate.json": (229033, "a4b154d59382c92083dc1bcf1ab46ebd1a6740284d8f9dd29709e2f5b72d402b"),
    "review.json": (306920, "be5e9dbc4307509ed7f3bcea0a05bb9da0f2b6714f79f299a48cc5af7370f23d"),
    "verification-metadata.xml": (237553, "14a73df5ef2b6808a64efc33abe3f7c5f17d0bd39e12ce4c9f5db28db41dca8d"),
    "manifest.json": (611, "fe0a7677c15134951f97ed51b6e6b694aa0a70be4dc850f41fcd1acd6fe8439d"),
}


def verify(directory):
    if not directory.is_dir() or directory.is_symlink():
        raise ValueError("Expected regular evidence directory")
    if {p.name for p in directory.iterdir()} != set(PINS):
        raise ValueError("Evidence directory is incomplete or contains unexpected files")
    for name, (size, digest) in PINS.items():
        p = directory / name
        if p.is_symlink() or not p.is_file() or p.stat().st_size != size:
            raise ValueError("Evidence file type or size differs: " + name)
        if hashlib.sha256(p.read_bytes()).hexdigest() != digest:
            raise ValueError("Evidence digest differs: " + name)
    source = Path(__file__).with_name("connected-maven-verification-metadata.py")
    spec = importlib.util.spec_from_file_location("maven_metadata_generator", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if module.generate(directory / "candidate.json", directory / "review.json") != (directory / "verification-metadata.xml").read_bytes():
        raise ValueError("Regenerated metadata differs")
    return len(PINS)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: verifier <reviewed evidence directory>")
    count = verify(Path(sys.argv[1]))
    print(f"CONNECTED_PERMANENT_MAVEN_EVIDENCE_PASS files={count} releaseApproved=false")
