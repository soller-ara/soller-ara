"""Read the private watch archive from the hourly workflow. Never publish here."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

WORKER = "https://soller-ara-admin.infosollerara.workers.dev/api/social-watch/collect"
AUDIENCE = "soller-ara:seguiment-instagram"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def read(url, token, method="GET"):
    request = Request(url, method=method, headers={"Authorization": f"Bearer {token}"})
    with build_opener(NoRedirect).open(request, timeout=30) as response:
        return json.load(response)


def collect(output):
    token_url = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]
    separator = "&" if "?" in token_url else "?"
    def workflow_token():
        return read(token_url + separator + urlencode({"audience": AUDIENCE}),
                    os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"])["value"]
    token = workflow_token()
    snapshot = read(WORKER, token)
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
        snapshot = read(WORKER, workflow_token())
    if not isinstance(snapshot["posts"], list) or not isinstance(snapshot["handles"], list):
        raise ValueError("Invalid archive")
    output.write_text(json.dumps({key: snapshot[key] for key in ("posts", "handles")},
                                 ensure_ascii=False), encoding="utf-8")
    print(f"SEGUIMENT: {len(snapshot['posts'])} entrades recents a l'arxiu.")


if __name__ == "__main__":
    try:
        collect(Path(os.environ["WATCH_SNAPSHOT"]))
    except (OSError, ValueError, KeyError) as error:
        # Keep the existing hourly collector running. Never log a token or a private row.
        print(f"::warning::Cuentas que sigo no disponible ({type(error).__name__}, "
              f"HTTP {getattr(error, 'code', '-')}). Se conserva el archivo anterior.")
