"""Save the Instagram snapshot sent by the Worker with the workflow dispatch."""
import json
import os
from pathlib import Path


def save_snapshot(raw, output):
    if not raw:
        print("SEGUIMENT: esta ejecución no recibió un archivo del Worker.")
        return
    try:
        snapshot = json.loads(raw)
        posts, handles = snapshot["posts"], snapshot["handles"]
        if not isinstance(posts, list) or not all(isinstance(item, dict) for item in posts):
            raise ValueError("posts")
        if not isinstance(handles, list) or not all(isinstance(handle, str) for handle in handles):
            raise ValueError("handles")
    except (ValueError, KeyError, TypeError):
        print("::warning::El archivo de Cuentas que sigo no es válido. Se conserva el anterior.")
        return
    payload = {"posts": posts, "handles": handles}
    if isinstance(snapshot.get("excerpts"), list):
        payload["excerpts"] = snapshot["excerpts"]
    output.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(f"SEGUIMENT: {len(posts)} entrades recents a l'arxiu; {len(handles)} comptes d'Instagram.")


if __name__ == "__main__":
    # GitHub prints step environment variables in the public run log. Read the
    # input from the runner's event file and log only the entry counts.
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    save_snapshot((event.get("inputs") or {}).get("watch_snapshot"), Path(os.environ["WATCH_SNAPSHOT"]))
