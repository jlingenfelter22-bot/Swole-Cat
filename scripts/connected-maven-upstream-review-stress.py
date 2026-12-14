"""Network-free regression for fixed-origin Maven review."""
import hashlib
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location("review", Path(__file__).with_name("connected-maven-upstream-review.py"))
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)
PAYLOAD = b"fixture data"
KOTLIN = dict(group="org.jetbrains.kotlin", module="kotlin-compiler-embeddable", version="2.2.20", file="kotlin-compiler-embeddable-2.2.20.jar", bytes=len(PAYLOAD), sha256=hashlib.sha256(PAYLOAD).hexdigest())


class Response:
    status = 200
    headers = {}
    def __init__(self, payload):
        self.payload = payload
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False
    def read(self, n):
        result, self.payload = self.payload[:n], self.payload[n:]
        return result


class OriginTests(unittest.TestCase):
    def test_exact_kotlin_origin(self):
        with patch.object(review.urllib.request, "build_opener") as build:
            opener = build.return_value
            opener.open.return_value = Response(PAYLOAD)
            result = review.fetch_one(KOTLIN)
            self.assertEqual(result["repository"], review.BASES[1])
            url = opener.open.call_args.args[0].full_url
            self.assertEqual(url, review.BASES[1] + "org/jetbrains/kotlin/kotlin-compiler-embeddable/2.2.20/kotlin-compiler-embeddable-2.2.20.jar")
            self.assertEqual(opener.open.call_count, 1)

    def test_no_redirect(self):
        with patch.object(review.urllib.request, "build_opener") as build:
            opener = build.return_value
            opener.open.side_effect = HTTPError("https://repo.maven.apache.org/", 301, "Moved", {}, None)
            with self.assertRaises(HTTPError):
                review.fetch_one(KOTLIN)
            self.assertEqual(opener.open.call_count, 1)

    def test_modified_bytes_rejected(self):
        with patch.object(review.urllib.request, "build_opener") as build:
            build.return_value.open.return_value = Response(b"x" * len(PAYLOAD))
            with self.assertRaisesRegex(ValueError, "Upstream content mismatch"):
                review.fetch_one(KOTLIN)

    def test_other_coordinate_unchanged(self):
        fixture = {**KOTLIN, "version": "2.2.21", "file": "kotlin-compiler-embeddable-2.2.21.jar"}
        with patch.object(review.urllib.request, "build_opener") as build:
            opener = build.return_value
            opener.open.side_effect = [HTTPError("https://dl.google.com/", 404, "Missing", {}, None), Response(PAYLOAD)]
            self.assertEqual(review.fetch_one(fixture)["repository"], review.BASES[1])
            urls = [call.args[0].full_url for call in opener.open.call_args_list]
            self.assertTrue(urls[0].startswith(review.BASES[0]))
            self.assertTrue(urls[1].startswith(review.BASES[1]))


if __name__ == "__main__":
    unittest.main()
