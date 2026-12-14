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


    def test_reviewed_origin_pins(self):
        path = Path(__file__).resolve().parents[1] / 'dev/connected/native-dependencies/maven-reviewed/candidate.json'
        artifacts = review.load_candidate(path)
        origins = review.reviewed_origins(artifacts)
        self.assertEqual(origins.count(review.BASES[0]), 407)
        self.assertEqual(origins.count(review.BASES[1]), 464)
        altered = [{**x} for x in artifacts]
        altered[0]['bytes'] += 1
        with self.assertRaisesRegex(ValueError, 'Reviewed origin entry differs'):
            review.reviewed_origins(altered)

    def test_explicit_origin_never_falls_back(self):
        fixture = {**KOTLIN, "version": "2.2.21", "file": "kotlin-compiler-embeddable-2.2.21.jar"}
        with patch.object(review.urllib.request, "build_opener") as build:
            opener = build.return_value
            opener.open.side_effect = HTTPError("https://repo.maven.apache.org/", 404, "Missing", {}, None)
            with self.assertRaisesRegex(ValueError, 'Artifact not found'):
                review.fetch_one(fixture, review.BASES[1])
            self.assertEqual(opener.open.call_count, 1)

    def test_exact_pinned_kotlin_uses_canonical_endpoint(self):
        pinned = {**KOTLIN, 'bytes': review.KOTLIN_BYTES, 'sha256': review.KOTLIN_SHA256}
        with patch.object(review.urllib.request, 'build_opener') as build:
            opener = build.return_value
            opener.open.side_effect = HTTPError('https://repo1.maven.org/', 301, 'Moved', {'Location': 'https://untrusted.invalid/'}, None)
            with self.assertRaises(HTTPError):
                review.fetch_one(pinned, review.BASES[1])
            self.assertEqual(opener.open.call_args.args[0].full_url, review.CENTRAL_CANONICAL + 'org/jetbrains/kotlin/kotlin-compiler-embeddable/2.2.20/kotlin-compiler-embeddable-2.2.20.jar')
            self.assertEqual(opener.open.call_count, 1)

    def test_exact_kotlin_pin_required(self):
        pinned = {**KOTLIN, 'bytes': review.KOTLIN_BYTES, 'sha256': review.KOTLIN_SHA256}
        for changed in ({**pinned, 'bytes': 1}, {**pinned, 'sha256': '0'*64}):
            with patch.object(review.urllib.request, 'build_opener') as build:
                with self.assertRaisesRegex(ValueError, 'Kotlin compiler pin differs'):
                    review.fetch_one(changed, review.BASES[1])
                build.return_value.open.assert_not_called()

    def test_canonical_endpoint_does_not_accept_different_bytes(self):
        pinned = {**KOTLIN, 'bytes': review.KOTLIN_BYTES, 'sha256': review.KOTLIN_SHA256}
        with patch.object(review.urllib.request, 'build_opener') as build:
            build.return_value.open.return_value = Response(PAYLOAD)
            with self.assertRaisesRegex(ValueError, 'Upstream content mismatch'):
                review.fetch_one(pinned, review.BASES[1])
            self.assertEqual(build.return_value.open.call_count, 1)

    def test_canonical_endpoint_not_available_to_other_coordinates(self):
        fixture = {**KOTLIN, "version": "2.2.21", "file": "kotlin-compiler-embeddable-2.2.21.jar"}
        with patch.object(review.urllib.request, 'build_opener') as build:
            with self.assertRaisesRegex(ValueError, 'Unapproved repository'):
                review.fetch_one(fixture, review.CENTRAL_CANONICAL)
            build.return_value.open.assert_not_called()
            build.return_value.open.return_value = Response(PAYLOAD)
            result = review.fetch_one(fixture, review.BASES[1])
            self.assertEqual(result['repository'], review.BASES[1])

    def test_bounded_cooldown_and_circuit(self):
        from unittest.mock import Mock
        rate = HTTPError("https://repo.maven.apache.org/", 429, "Limited", {"Retry-After": "75"}, None)
        fetch = Mock(side_effect=[rate, {**KOTLIN, 'result': 'matched'}, rate])
        sleep = Mock()
        results = review.review_origin(list(enumerate([KOTLIN]*4)), review.BASES[1], fetch, sleep)
        sleep.assert_called_once_with(75)
        self.assertEqual(fetch.call_count, 3)
        self.assertEqual([x[1]['result'] for x in results], ['matched', 'failed', 'failed', 'failed'])
        self.assertIn('not fetched', results[-1][1]['error'])

    def test_long_retry_after_fails_closed(self):
        from unittest.mock import Mock
        fetch = Mock(side_effect=HTTPError("https://repo.maven.apache.org/", 429, "Limited", {"Retry-After": "3600"}, None))
        sleep = Mock()
        results = review.review_origin(list(enumerate([KOTLIN]*3)), review.BASES[1], fetch, sleep)
        sleep.assert_not_called()
        self.assertEqual(fetch.call_count, 1)
        self.assertTrue(all(x[1]['result'] == 'failed' for x in results))

    def test_redirect_never_retried(self):
        from unittest.mock import Mock
        fetch = Mock(side_effect=HTTPError("https://repo.maven.apache.org/", 301, "Moved", {}, None))
        sleep = Mock()
        results = review.review_origin([(0, KOTLIN)], review.BASES[1], fetch, sleep)
        sleep.assert_not_called()
        self.assertEqual(fetch.call_count, 1)
        self.assertEqual(results[0][1]['result'], 'failed')



if __name__ == "__main__":
    unittest.main()
