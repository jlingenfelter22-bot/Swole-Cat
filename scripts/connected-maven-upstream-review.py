"""Review an exact Maven cache candidate against independent HTTPS downloads.
A match is repository byte equivalence, not publisher or vulnerability approval.
"""
import argparse
import concurrent.futures
import hashlib
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PIN = '08ef58ef6c3731a93ee798cab76329a60de2cecccbdf34933d64318036c99078'
BASES = ('https://dl.google.com/dl/android/maven2/', 'https://repo.maven.apache.org/maven2/')
FIELDS = ('group', 'module', 'version', 'file', 'bytes', 'sha256')
MAX_BYTES = 512 * 1024**2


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


def fetch_one(x):
    path = '/'.join(urllib.parse.quote(s, safe='') for s in (*x['group'].split('.'), x['module'], x['version'], x['file']))
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    # This exact JAR was independently matched at Maven Central in D227.
    # Google Maven now redirects this coordinate. Never follow a redirect;
    # request the previously matched repository directly instead.
    kotlin_compiler = ('org.jetbrains.kotlin', 'kotlin-compiler-embeddable', '2.2.20', 'kotlin-compiler-embeddable-2.2.20.jar')
    coordinate = tuple(x[k] for k in FIELDS[:4])
    bases = (BASES[1],) if coordinate == kotlin_compiler else BASES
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
    def review(x):
        try:
            return fetch_one(x)
        except Exception as error:
            return {**x, 'result': 'failed', 'error': str(error)[:200]}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(review, artifacts))
    failures = sum(x['result'] != 'matched' for x in results)
    report = {'version': 1, 'candidateSha256': PIN, 'artifactCount': len(results), 'matched': len(results)-failures, 'failed': failures, 'publisherApproval': False, 'releaseApproved': False, 'artifacts': results}
    with args.report.open('x', encoding='utf-8') as out:
        json.dump(report, out, indent=2)
        out.write('\n')
    print(f'CONNECTED_MAVEN_UPSTREAM_REVIEW matched={len(results)-failures} failed={failures}', flush=True)
    require(failures == 0, 'Upstream review incomplete')


if __name__ == '__main__':
    main()
