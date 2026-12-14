import hashlib
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

CANDIDATE_FILE = "a4b154d59382c92083dc1bcf1ab46ebd1a6740284d8f9dd29709e2f5b72d402b"
REPORT_FILE = "be5e9dbc4307509ed7f3bcea0a05bb9da0f2b6714f79f299a48cc5af7370f23d"
INVENTORY = "08ef58ef6c3731a93ee798cab76329a60de2cecccbdf34933d64318036c99078"
BASES = {"https://dl.google.com/dl/android/maven2/", "https://repo.maven.apache.org/maven2/"}
NS = "https://schema.gradle.org/dependency-verification"

def require(condition, message):
    if not condition:
        raise ValueError(message)

def digest(raw):
    return hashlib.sha256(raw).hexdigest()

def read_pinned(path, expected):
    raw = Path(path).read_bytes()
    require(digest(raw) == expected, "Pinned evidence bytes differ")
    return json.loads(raw)

def generate(candidate_path, review_path):
    candidate = read_pinned(candidate_path, CANDIDATE_FILE)
    review = read_pinned(review_path, REPORT_FILE)
    require(candidate["inventorySha256"] == review["candidateSha256"] == INVENTORY, "Inventory identity differs")
    require(candidate["independentlyVerified"] is False and review["publisherApproval"] is False and review["releaseApproved"] is False, "Unexpected approval claim")
    require(candidate["artifactCount"] == review["artifactCount"] == review["matched"] == 871 and review["failed"] == 0, "Incomplete review")
    require(len(candidate["artifacts"]) == len(review["artifacts"]) == 871, "Unexpected artifact count")
    ET.register_namespace("", NS)
    def element(parent, name, attrs=None):
        return ET.SubElement(parent, "{" + NS + "}" + name, attrs or {})
    root = ET.Element("{" + NS + "}verification-metadata")
    config = element(root, "configuration")
    element(config, "verify-metadata").text = "true"
    element(config, "verify-signatures").text = "false"
    components = element(root, "components")
    current = None
    seen = set()
    for artifact, matched in zip(candidate["artifacts"], review["artifacts"]):
        require(matched == {**artifact, "repository": matched.get("repository"), "result": "matched"} and matched["repository"] in BASES, "Review entry differs")
        coord = tuple(artifact[k] for k in ("group", "module", "version"))
        key = (*coord, artifact["file"])
        require(key not in seen, "Duplicate artifact")
        seen.add(key)
        if coord != current:
            component = element(components, "component", dict(zip(("group", "name", "version"), coord)))
            current = coord
        child = element(component, "artifact", {"name": artifact["file"]})
        element(child, "sha256", {"value": artifact["sha256"], "origin": "D227 independent repository byte review"})
    ET.indent(root, space="   ")
    return ET.tostring(root, encoding="utf-8", xml_declaration=True) + b"\n"

if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("Usage: generator candidate.json review.json output.xml")
    data = generate(*sys.argv[1:3])
    with Path(sys.argv[3]).open("xb") as out:
        out.write(data)
    print("CONNECTED_MAVEN_VERIFICATION_METADATA sha256=" + digest(data))
