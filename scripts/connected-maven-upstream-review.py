"""Review an exact Maven cache candidate against independent HTTPS downloads.
A match is repository byte equivalence, not publisher or vulnerability approval.
"""
import argparse
import concurrent.futures
import hashlib
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PIN = '08ef58ef6c3731a93ee798cab76329a60de2cecccbdf34933d64318036c99078'
BASES = ('https://dl.google.com/dl/android/maven2/', 'https://repo.maven.apache.org/maven2/')
FIELDS = ('group', 'module', 'version', 'file', 'bytes', 'sha256')
MAX_BYTES = 512 * 1024**2
CENTRAL_CANONICAL = 'https://repo1.maven.org/maven2/'
KOTLIN_COMPILER = ('org.jetbrains.kotlin', 'kotlin-compiler-embeddable', '2.2.20', 'kotlin-compiler-embeddable-2.2.20.jar')
KOTLIN_BYTES = 56907103
KOTLIN_SHA256 = '1c6c3f810bfe6a41abcbc34b3a2ef639f1e3f4aeed3a953a4b0974eea4f41889'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'Duplicate JSON key')
        result[key] = value
    return result


def segment(value):
    return isinstance(value, str) and value not in ('.', '..') and re.fullmatch(r'[A-Za-z0-9_.+-]{1,240}', value) is not None


def load_candidate(path):
    require(path.stat().st_size <= 8 * 1024**2, 'Inventory too large')
    d = json.loads(path.read_bytes(), object_pairs_hook=unique_pairs)
    require(list(d) == ['version', 'source', 'independentlyVerified', 'artifactCount', 'artifacts', 'inventorySha256'], 'Inventory shape')
    require(type(d['version']) is int and d['version'] == 1 and d['source'] == 'disposable-gradle-cache' and d['independentlyVerified'] is False, 'Inventory source or trust claim')
    a = d['artifacts']
    require(isinstance(a, list) and type(d['artifactCount']) is int and d['artifactCount'] == len(a) == 871, 'Inventory count')
    keys = []
    for x in a:
        require(isinstance(x, dict) and tuple(x) == FIELDS, 'Artifact shape')
        require(all(segment(x[k]) for k in FIELDS[:4]) and all(segment(g) for g in x['group'].split('.')), 'Unsafe coordinate')
        prefix = x['module'] + '-' + x['version']
        require(x['file'].startswith((prefix + '.', prefix + '-')), 'Artifact name mismatch')
        require(type(x['bytes']) is int and 0 < x['bytes'] <= MAX_BYTES and isinstance(x['sha256'], str) and re.fullmatch(r'[a-f0-9]{64}', x['sha256']), 'Invalid artifact bytes or digest')
        keys.append(':'.join(x[k] for k in FIELDS[:4]))
    require(keys == sorted(set(keys)), 'Unsorted or duplicate artifact')
    digest = d.pop('inventorySha256')
    require(digest == PIN == hashlib.sha256(json.dumps(d, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest(), 'Inventory digest mismatch')
    return a


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_one(x, origin=None):
    path = '/'.join(urllib.parse.quote(s, safe='') for s in (*x['group'].split('.'), x['module'], x['version'], x['file']))
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    coordinate = tuple(x[k] for k in FIELDS[:4])
    require(origin is None or origin in BASES, 'Unapproved repository')
    # Directly select the other documented HTTPS endpoint of Maven Central
    # for the exact reviewed JAR only. Never use a redirect Location or switch
    # hosts after a 429. Keep this request in the Central serial worker.
    # https://central.sonatype.org/faq/ssl/
    if origin == BASES[1] and coordinate == KOTLIN_COMPILER:
        require(x['bytes'] == KOTLIN_BYTES and x['sha256'] == KOTLIN_SHA256,
                'Kotlin compiler pin differs')
        bases = (CENTRAL_CANONICAL,)
    else:
        bases = (origin,) if origin is not None else ((BASES[1],) if coordinate == KOTLIN_COMPILER else BASES)
    for base in bases:
        try:
            with opener.open(urllib.request.Request(base + path, headers={'Accept-Encoding': 'identity', 'User-Agent': 'SwoleCat-Maven-Review/1'}), timeout=30) as response:
                require(response.status == 200 and response.headers.get('Content-Encoding', 'identity') == 'identity', 'Unexpected response')
                h = hashlib.sha256()
                total = 0
                while chunk := response.read(128 * 1024):
                    total += len(chunk)
                    require(total <= x['bytes'], 'Upstream size exceeded')
                    h.update(chunk)
                require(total == x['bytes'] and h.hexdigest() == x['sha256'], 'Upstream content mismatch')
                return {**x, 'repository': base, 'result': 'matched'}
        except urllib.error.HTTPError as error:
            if error.code not in (404, 410):
                raise
    raise ValueError('Artifact not found in allowed repositories')



def reviewed_origins(artifacts):
    path = Path(__file__).resolve().parents[1] / 'dev/connected/native-dependencies/maven-reviewed/review.json'
    raw = path.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == 'be5e9dbc4307509ed7f3bcea0a05bb9da0f2b6714f79f299a48cc5af7370f23d', 'Reviewed origins digest mismatch')
    report = json.loads(raw, object_pairs_hook=unique_pairs)
    require(report['candidateSha256'] == PIN and report['matched'] == report['artifactCount'] == len(artifacts) and report['failed'] == 0 and report['publisherApproval'] is False and report['releaseApproved'] is False, 'Reviewed origins incomplete')
    require(len(report['artifacts']) == len(artifacts), 'Reviewed origins count mismatch')
    origins = []
    for x, matched in zip(artifacts, report['artifacts']):
        origin = matched.get('repository')
        require(origin in BASES and matched == {**x, 'repository': origin, 'result': 'matched'}, 'Reviewed origin entry differs')
        origins.append(origin)
    return origins


def review_origin(entries, origin, fetch=fetch_one, sleep=time.sleep):
    # One serial request stream per approved origin, one cooldown per stream.
    # A repeated 429 opens a circuit: remaining entries are explicitly failed.
    # Never follow redirects, change origin after a failure, or accept unverified bytes.
    require(origin in BASES, 'Unapproved repository')
    cooled = False
    blocked = False
    results = []
    for index, x in entries:
        if blocked:
            results.append((index, {**x, 'result': 'failed', 'error': 'Repository rate-limit circuit open; not fetched'}))
            continue
        while True:
            try:
                result = fetch(x, origin)
                break
            except urllib.error.HTTPError as error:
                if error.code == 429 and not cooled:
                    cooled = True
                    retry_after = error.headers.get('Retry-After', '') if error.headers else ''
                    # Respect numeric server delays up to the bounded budget.
                    # For longer delays or unrecognized nonempty values, stop.
                    if retry_after and (not retry_after.isascii() or not retry_after.isdecimal() or len(retry_after) > 4 or int(retry_after) > 120):
                        blocked = True
                    else:
                        delay = max(60, int(retry_after or '0'))
                        print(f'CONNECTED_MAVEN_ORIGIN_BACKOFF origin={origin} seconds={delay}', flush=True)
                        sleep(delay)
                        continue
                if error.code == 429:
                    blocked = True
                result = {**x, 'result': 'failed', 'error': f'HTTP Error {error.code}'}
                break
            except Exception as error:
                result = {**x, 'result': 'failed', 'error': str(error)[:200]}
                break
        results.append((index, result))
    return results


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('candidate', type=Path)
    p.add_argument('--validate-only', action='store_true')
    p.add_argument('--report', type=Path)
    args = p.parse_args()
    artifacts = load_candidate(args.candidate)
    print(f'CONNECTED_MAVEN_CANDIDATE_VALIDATED count={len(artifacts)} digest={PIN}', flush=True)
    if args.validate_only:
        return
    require(args.report is not None, 'Report path required')
    origins = reviewed_origins(artifacts)
    groups = {base: [(i, x) for i, x in enumerate(artifacts) if origins[i] == base] for base in BASES}
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(review_origin, groups[base], base) for base in BASES]
        indexed = [entry for future in futures for entry in future.result()]
    require(sorted(i for i, _ in indexed) == list(range(len(artifacts))), 'Review coverage mismatch')
    results = [item for _, item in sorted(indexed)]
    failures = sum(x['result'] != 'matched' for x in results)
    report = {'version': 1, 'candidateSha256': PIN, 'artifactCount': len(results), 'matched': len(results)-failures, 'failed': failures, 'publisherApproval': False, 'releaseApproved': False, 'artifacts': results}
    with args.report.open('x', encoding='utf-8') as out:
        json.dump(report, out, indent=2)
        out.write('\n')
    print(f'CONNECTED_MAVEN_UPSTREAM_REVIEW matched={len(results)-failures} failed={failures}', flush=True)
    require(failures == 0, 'Upstream review incomplete')


if __name__ == '__main__':
    main()
