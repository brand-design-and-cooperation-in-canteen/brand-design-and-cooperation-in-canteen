import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone

import jwt

from database import LOCAL


def signing_key():
    configured = os.environ.get("MENU_JWT_SECRET")
    if configured:
        if len(configured.encode()) < 32:
            raise ValueError("MENU_JWT_SECRET 至少需要 32 字节")
        return configured
    path = LOCAL / "jwt.key"
    # Publish a complete key atomically when multiple workers start together.
    if not path.exists():
        tmp = LOCAL / f"jwt-{secrets.token_hex(8)}.tmp"
        try:
            with open(os.open(tmp, os.O_WRONLY | os.O_EXCL | os.O_CREAT, 0o600), "w") as f:
                f.write(secrets.token_hex(32))
            try:
                if os.name == "nt":
                    os.rename(tmp, path)
                else:
                    os.link(tmp, path)
            except FileExistsError:
                pass
        finally:
            tmp.unlink(missing_ok=True)
    return path.read_text().strip()


KEY = signing_key()


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**15,
                            r=8, p=1, maxmem=64 * 1024 * 1024)
    return f"{salt}.{digest.hex()}"


def password_matches(password, stored):
    return hmac.compare_digest(password_hash(password, stored.split(".")[0]), stored)


def issue_token(user_id):
    now = datetime.now(timezone.utc)
    return jwt.encode({"sub": str(user_id), "iat": now, "exp": now + timedelta(hours=2),
                       "iss": "menu-api"}, KEY, algorithm="HS256")


def token_user_id(token):
    claims = jwt.decode(token, KEY, algorithms=["HS256"], issuer="menu-api",
                        options={"require": ["sub", "exp", "iat"]})
    return int(claims["sub"])
