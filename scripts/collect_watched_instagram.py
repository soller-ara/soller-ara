"""Read the private watch archive from the hourly workflow. Never publish here."""
from concurrent.futures import ThreadPoolExecutor
from base64 import urlsafe_b64decode
import json
import os
from pathlib import Path
import sys
import time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

WORKER = "https://soller-ara-admin.infosollerara.workers.dev/api/social-watch/collect"
AUDIENCE = "soller-ara:seguiment-instagram"
ISSUER = "https://token.actions.githubusercontent.com"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def read(url, token, method="GET"):
    request = Request(url, method=method, headers={"Authorization": f"Bearer {token}"})
    with build_opener(NoRedirect).open(request, timeout=30) as response:
        return json.load(response)


def workflow_token():
    token_url = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]
    separator = "&" if "?" in token_url else "?"
    try:
        return read(token_url + separator + urlencode({"audience": AUDIENCE}),
                    os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"])["value"]
    except (OSError, ValueError, KeyError) as error:
        raise RuntimeError(f"credencial OIDC de GitHub, HTTP {getattr(error, 'code', '-')}") from error


def report_identity(token):
    """Report only the names of mismatching claims. Never print the token or its claims."""
    try:
        head, body, _ = token.split(".")
        decode = lambda value: json.loads(urlsafe_b64decode(value + "=" * (-len(value) % 4)))
        header, claims = decode(head), decode(body)
        expected = {
            "iss": ISSUER, "aud": AUDIENCE, "repository": "soller-ara/soller-ara",
            "repository_id": "1370101921", "ref": "refs/heads/main",
            "workflow_ref": "soller-ara/soller-ara/.github/workflows/update-sources.yml@refs/heads/main",
        }
        issues = [key for key, value in expected.items() if claims.get(key) != value]
        if claims.get("event_name") not in {"schedule", "workflow_dispatch", "push"}:
            issues.append("event_name")
        now = time.time()
        if type(claims.get("exp")) is not int or claims["exp"] <= now:
            issues.append("exp")
        if type(claims.get("nbf")) is not int or claims["nbf"] > now + 30:
            issues.append("nbf")
        if header.get("alg") != "RS256":
            issues.append("alg")
        if issues:
            print("SEGUIMENT: identidad OIDC con discrepancias en " + ", ".join(issues) + ".")
        else:
            print("SEGUIMENT: la identidad OIDC coincide con la configuración del Worker.")
    except (ValueError, KeyError, TypeError):
        print("SEGUIMENT: no se pudo interpretar la identidad OIDC.")


def read_archive(token):
    try:
        return read(WORKER, token)
    except HTTPError as error:
        body = error.read(2048)
        try:
            denied = json.loads(body).get("error") == "Workflow no autorizado."
        except (ValueError, AttributeError):
            denied = False
        if error.code == 403:
            report_identity(token)
            markers = []
            lower = body.lower()
            for label, fragments in {
                "proxy": (b"proxy", b"egress", b"mitmproxy", b"blocked by policy"),
                "cloudflare_access": (b"cloudflare access", b"cloudflareaccess.com"),
                "cloudflare_challenge": (b"just a moment", b"/cdn-cgi/challenge-platform", b"cf-chl-"),
                "unavailable": (b"site unavailable", b"unable to access"),
            }.items():
                if any(fragment in lower for fragment in fragments):
                    markers.append(label)
            mime = error.headers.get_content_type()
            print(f"SEGUIMENT: formato={mime}; cf-ray={'sí' if error.headers.get('CF-Ray') else 'no'}; "
                  f"desafío={'sí' if error.headers.get('cf-mitigated') else 'no'}; señales={','.join(markers) or 'ninguna'}.")
            try:
                # The public health endpoint distinguishes a service-wide denial from a rejected credential.
                health_url = WORKER.split("/api/", 1)[0] + "/health"
                with build_opener(NoRedirect).open(Request(health_url), timeout=10) as response:
                    health = json.load(response)
                print("SEGUIMENT: /health accesible; capacidad="
                      + ("sí" if "social_watch_publication" in health.get("capabilities", []) else "no") + ".")
            except (OSError, ValueError) as health_error:
                print(f"SEGUIMENT: /health no disponible, HTTP {getattr(health_error, 'code', '-')}.")
        origin = "validador OIDC del Worker" if denied else "respuesta HTTP de Cloudflare"
        raise RuntimeError(f"{origin}, HTTP {error.code}") from error


def collect(output, probe=False):
    token = workflow_token()
    snapshot = read_archive(token)
    if probe:
        print(f"SEGUIMENT: acceso de solo lectura confirmado; {len(snapshot['posts'])} entradas recientes.")
        return
    due = snapshot["due"]
    if due:
        def check(account):
            try:
                read(WORKER + "?" + urlencode({"account": account}), token, "POST")
                return True
            except (OSError, ValueError):
                return False
        with ThreadPoolExecutor(max_workers=5) as pool:
            checked = sum(pool.map(check, due))
        print(f"SEGUIMENT: sol·licitades {checked}/{len(due)} revisions d'Instagram.")
        snapshot = read_archive(workflow_token())
    if not isinstance(snapshot["posts"], list) or not isinstance(snapshot["handles"], list):
        raise ValueError("Invalid archive")
    output.write_text(json.dumps({key: snapshot[key] for key in ("posts", "handles")},
                                 ensure_ascii=False), encoding="utf-8")
    print(f"SEGUIMENT: {len(snapshot['posts'])} entrades recents a l'arxiu.")


if __name__ == "__main__":
    probe = "--probe" in sys.argv
    try:
        collect(None if probe else Path(os.environ["WATCH_SNAPSHOT"]), probe=probe)
    except RuntimeError as error:
        print(f"::warning::Cuentas que sigo no disponible ({error}). Se conserva el archivo anterior.")
        if probe:
            raise SystemExit(1)
    except (OSError, ValueError, KeyError) as error:
        # Keep the existing hourly collector running. Never log a token or a private row.
        print(f"::warning::Cuentas que sigo no disponible ({type(error).__name__}, "
              f"HTTP {getattr(error, 'code', '-')}). Se conserva el archivo anterior.")
        if probe:
            raise SystemExit(1)
