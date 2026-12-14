"""Import the exact D227/D228 metadata archive without approving a release."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
import zipfile

ARCHIVE_SHA = "35dacfd7d92743cc9314c18101238fca1b5f6afeff576bbd94833d49833d2599"
FILES = {
    "candidate.json": "a4b154d59382c92083dc1bcf1ab46ebd1a6740284d8f9dd29709e2f5b72d402b",
    "review.json": "be5e9dbc4307509ed7f3bcea0a05bb9da0f2b6714f79f299a48cc5af7370f23d",
    "verification-metadata.xml": "14a73df5ef2b6808a64efc33abe3f7c5f17d0bd39e12ce4c9f5db28db41dca8d",
}
MANIFEST = {
    "version": 1,
    "sourceCommit": "33c49116f9eb3f66d62072cac2e7d2f4d48d76e2",
    "sourceRun": 49318710799,
    "inventorySha256": "08ef58ef6c3731a93ee798cab76329a60de2cecccbdf34933d64318036c99078",
    "artifactsMatched": 871,
    "publisherApproval": False,
    "releaseApproved": False,
    "strictBuildValidated": False,
    "files": FILES,
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def verified_files(archive):
    require(archive.is_file() and not archive.is_symlink(), "Expected regular archive")
    require(archive.stat().st_size == 140302, "Archive size differs")
    raw = archive.read_bytes()
    require(sha(raw) == ARCHIVE_SHA, "Archive digest differs")
    import io
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        names = z.namelist()
        require(len(names) == 4 and set(names) == {*FILES, "manifest.json"}, "Archive entries differ")
        require(all(0 < info.file_size <= 8 * 1024**2 for info in z.infolist()), "Archive entry size differs")
        result = {name: z.read(name) for name in names}
    for name, digest in FILES.items():
        require(sha(result[name]) == digest, "Evidence digest differs: " + name)
    require(result["manifest.json"] == (json.dumps(MANIFEST, indent=2) + "\n").encode(), "Evidence manifest differs")
    return result


def import_archive(archive, dest):
    files = verified_files(archive)
    require(dest.parent.is_dir() and not dest.parent.is_symlink(), "Existing regular destination parent required")
    require(not os.path.lexists(dest), "Destination already exists")
    stage = Path(tempfile.mkdtemp(prefix=".maven-evidence-", dir=dest.parent))
    try:
        for name, data in files.items():
            (stage / name).write_bytes(data)
        # Reserve a new directory exclusively; never replace existing evidence.
        dest.mkdir()
        try:
            for name in sorted(files):
                with (dest / name).open("xb") as out:
                    out.write((stage / name).read_bytes())
            for name, data in files.items():
                require((dest / name).read_bytes() == data, "Imported bytes differ")
        except BaseException:
            # No automatic deletion of destination files after a partial import.
            raise
    finally:
        shutil.rmtree(stage)
    return len(files)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--destination", type=Path)
    args = parser.parse_args()
    count = import_archive(args.archive, args.destination) if args.destination else len(verified_files(args.archive))
    print(f"CONNECTED_MAVEN_EVIDENCE_ARCHIVE_PASS files={count} sha256={ARCHIVE_SHA} releaseApproved=false")


if __name__ == "__main__":
    main()
