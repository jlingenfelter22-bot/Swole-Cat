"""Encrypt a verified offline Lab export for one explicitly pinned recipient.

This helper does not grant retention approval, upload files, or accept private keys.
The public repository delivery path remains disabled until separately reviewed.
"""
import hashlib
import io
import json
import os
import re
import stat
import subprocess
import tarfile
import tempfile
from pathlib import Path

APK = 'SwoleCat-Connected-Lab.apk'
REPORT = 'retained-lab-report.json'
MAX_APK = 64 * 1024**2
MAX_REPORT = 16384
MAX_KEY = 65536


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def read_regular(path, limit):
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 < before.st_size <= limit,
            'Unexpected source file shape')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as stream:
        actual = os.fstat(stream.fileno())
        require((actual.st_dev, actual.st_ino, actual.st_size, actual.st_nlink) ==
                (before.st_dev, before.st_ino, before.st_size, before.st_nlink), 'Source changed')
        raw = stream.read(limit + 1)
    require(len(raw) == before.st_size, 'Source size changed')
    return raw


def verified_export(folder):
    folder = Path(folder).absolute()
    require(folder.is_dir() and not folder.is_symlink() and folder.resolve() == folder,
            'Unexpected export directory')
    require({p.name for p in folder.iterdir()} == {APK, REPORT}, 'Unexpected export file set')
    apk, report = read_regular(folder / APK, MAX_APK), read_regular(folder / REPORT, MAX_REPORT)
    data = json.loads(report)
    require(data.get('applicationId') == 'com.jlingenfelter.swolecat.connectedlab' and
            data.get('signedApkBytes') == len(apk) and data.get('signedApkSha256') == digest(apk),
            'Retained APK digest or identity differs')
    require(all(data.get(k) is True for k in ('stageCleanupVerified', 'artifactRetained', 'strictMavenVerified',
                                             'v2Verified', 'v3Verified', 'alignmentVerified', 'contentVerified', 'ephemeralKey')) and
            all(data.get(k) is False for k in ('keyExported', 'deviceApproved', 'releaseApproved')),
            'Retained evidence differs')
    return apk, report


def gpg(home, *args):
    result = subprocess.run(['/usr/bin/gpg', '--no-options', '--homedir', str(home), '--batch', '--no-tty',
                             '--no-auto-key-retrieve', '--auto-key-locate', 'clear', *args],
                            env={'PATH': '/usr/bin:/bin', 'HOME': str(home), 'LC_ALL': 'C'},
                            capture_output=True, timeout=90)
    require(result.returncode == 0, 'GPG operation failed')
    return result.stdout


def seal_retained_artifact(folder, public_key, fingerprint, key_sha256, destination):
    require(isinstance(public_key, bytes) and 0 < len(public_key) <= MAX_KEY and
            public_key.startswith(b'-----BEGIN PGP PUBLIC KEY BLOCK-----\n') and
            public_key.rstrip(b'\n').endswith(b'-----END PGP PUBLIC KEY BLOCK-----') and
            public_key.count(b'-----BEGIN ') == public_key.count(b'-----END ') == 1,
            'Expected one armored public key')
    require(isinstance(fingerprint, str) and re.fullmatch(r'[A-F0-9]{40}', fingerprint) and
            isinstance(key_sha256, str) and re.fullmatch(r'[a-f0-9]{64}', key_sha256) and
            digest(public_key) == key_sha256, 'Recipient pin differs')
    destination = Path(destination).absolute()
    require(destination.name == 'SwoleCat-Connected-Lab.tar.gpg' and destination.parent.is_dir() and
            destination.parent.resolve() == destination.parent and destination.parent != Path(folder).resolve(),
            'Unexpected encrypted destination')
    require(not destination.exists() and not destination.is_symlink(), 'Encrypted destination exists')
    apk, report = verified_export(folder)
    with tempfile.TemporaryDirectory(prefix='swolecat-lab-seal-') as temp:
        home = Path(temp) / 'gnupg'
        home.mkdir(mode=0o700)
        keyfile = Path(temp) / 'recipient.asc'
        keyfile.write_bytes(public_key)
        gpg(home, '--import', str(keyfile))
        rows = gpg(home, '--with-colons', '--fingerprint', '--list-keys').decode('ascii').splitlines()
        primaries = []
        pending = False
        for row in rows:
            fields = row.split(':')
            if fields[0] == 'pub':
                pending = True
            elif fields[0] == 'sub':
                pending = False
            elif fields[0] == 'fpr' and pending:
                primaries.append(fields[9])
                pending = False
        require(primaries == [fingerprint], 'Imported recipient fingerprint differs')
        secrets = gpg(home, '--with-colons', '--list-secret-keys').decode('ascii').splitlines()
        require(not any(line.startswith(('sec:', 'ssb:')) for line in secrets), 'Private key forbidden')
        archive = Path(temp) / 'lab.tar'
        with tarfile.open(archive, 'w', format=tarfile.USTAR_FORMAT) as tar:
            for name, raw in ((APK, apk), (REPORT, report)):
                entry = tarfile.TarInfo(name)
                entry.size = len(raw)
                entry.mode = 0o600
                tar.addfile(entry, io.BytesIO(raw))
        encrypted = Path(temp) / 'lab.tar.gpg'
        status = gpg(home, '--status-fd', '1', '--trust-model', 'always', '--recipient', fingerprint,
                     '--output', str(encrypted), '--encrypt', str(archive))
        require(b'[GNUPG:] END_ENCRYPTION' in status, 'Encryption status missing')
        ciphertext = read_regular(encrypted, MAX_APK + 1024**2)
        with destination.open('xb') as stream:
            stream.write(ciphertext)
        os.chmod(destination, 0o600)
        require(read_regular(destination, MAX_APK + 1024**2) == ciphertext, 'Encrypted output differs')
    return {'ciphertextSha256': digest(ciphertext), 'ciphertextBytes': len(ciphertext),
            'recipientFingerprint': fingerprint, 'recipientKeySha256': key_sha256,
            'deviceApproved': False, 'releaseApproved': False}
