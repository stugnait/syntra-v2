from __future__ import annotations

import gzip
import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


DATA_API_BASE = "https://open.faceit.com/data/v4"
DOWNLOAD_API_URL = "https://open.faceit.com/download/v2/demos/download"
CONNECT_TIMEOUT = 30
DOWNLOAD_TIMEOUT = 180


class FaceitApiError(RuntimeError):
    pass


def load_local_env() -> None:
    candidates = [
        Path.cwd() / ".env",
        Path(__file__).resolve().parents[2] / ".env",
        Path(__file__).resolve().parents[3] / ".env",
    ]

    for path in candidates:
        if not path.exists():
            continue
        try:
            lines = path.read_text(encoding="utf-8").splitlines()
        except Exception:
            continue

        for line in lines:
            raw = line.strip()
            if not raw or raw.startswith("#") or "=" not in raw:
                continue
            key, value = raw.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and value and not os.environ.get(key):
                os.environ[key] = value


def _api_key() -> str:
    load_local_env()
    return os.getenv("FACEIT_API_KEY", "").strip()


def _download_token() -> str:
    load_local_env()
    return (
        os.getenv("FACEIT_DOWNLOADS_API_TOKEN", "").strip()
        or os.getenv("FACEIT_DOWNLOAD_API_TOKEN", "").strip()
    )


def _json_request(url: str, *, token: str, method: str = "GET", body: dict[str, Any] | None = None) -> dict[str, Any]:
    data = None
    headers = {
        "Accept": "application/json",
        "Authorization": f"Bearer {token}",
    }

    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"

    request = Request(url, data=data, headers=headers, method=method)

    try:
        with urlopen(request, timeout=CONNECT_TIMEOUT) as response:
            raw = response.read().decode("utf-8")
            return json.loads(raw or "{}")
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise FaceitApiError(f"FACEIT HTTP {exc.code}: {detail[:500]}") from exc
    except URLError as exc:
        raise FaceitApiError(f"FACEIT request failed: {exc.reason}") from exc
    except json.JSONDecodeError as exc:
        raise FaceitApiError("FACEIT returned invalid JSON") from exc


def _data_get(path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    token = _api_key()
    if not token:
        raise FaceitApiError("FACEIT_API_KEY is empty. Add it to backend/.env and restart Django.")

    query = f"?{urlencode(params)}" if params else ""
    return _json_request(f"{DATA_API_BASE}{path}{query}", token=token)


def find_player(*, nickname: str = "", steam_id: str = "") -> dict[str, Any]:
    nickname = str(nickname or "").strip()
    steam_id = str(steam_id or "").strip()

    if nickname:
        return _data_get("/players", {"nickname": nickname, "game": "cs2"})
    if steam_id:
        return _data_get("/players", {"game": "cs2", "game_player_id": steam_id})

    raise FaceitApiError("Provide FACEIT nickname or SteamID64.")


def player_identity_from_faceit(player: dict[str, Any]) -> dict[str, Any]:
    games = player.get("games") if isinstance(player.get("games"), dict) else {}
    cs2 = games.get("cs2") if isinstance(games.get("cs2"), dict) else {}
    csgo = games.get("csgo") if isinstance(games.get("csgo"), dict) else {}
    game = cs2 or csgo or {}

    return {
        "faceit_player_id": str(player.get("player_id") or ""),
        "faceit_nickname": str(player.get("nickname") or ""),
        "steam_id": str(game.get("game_player_id") or ""),
        "raw": player,
    }


def get_player_history(faceit_player_id: str, *, limit: int = 5, offset: int = 0) -> list[dict[str, Any]]:
    payload = _data_get(
        f"/players/{faceit_player_id}/history",
        {"game": "cs2", "limit": max(1, min(int(limit or 5), 20)), "offset": max(0, int(offset or 0))},
    )
    items = payload.get("items")
    return items if isinstance(items, list) else []


def get_match(match_id: str) -> dict[str, Any]:
    return _data_get(f"/matches/{match_id}")


def signed_demo_url(resource_url: str) -> str:
    token = _download_token()
    if not token:
        raise FaceitApiError(
            "FACEIT demo files are private. Add FACEIT_DOWNLOADS_API_TOKEN with Downloads API scope to backend/.env."
        )

    payload = _json_request(
        DOWNLOAD_API_URL,
        token=token,
        method="POST",
        body={"resource_url": resource_url},
    )

    nested = payload.get("payload") if isinstance(payload, dict) else {}
    download_url = str((nested or {}).get("download_url") or "").strip()
    if not download_url:
        raise FaceitApiError("FACEIT Downloads API did not return payload.download_url.")
    return download_url


def _download_url_to_temp(url: str) -> Path:
    clean_url = url.lower().split("?")[0]
    if clean_url.endswith(".zst"):
        suffix = ".dem.zst"
    elif clean_url.endswith(".gz"):
        suffix = ".dem.gz"
    else:
        suffix = ".dem"
    fd, raw_name = tempfile.mkstemp(prefix="faceit_demo_", suffix=suffix)
    os.close(fd)
    raw_path = Path(raw_name)

    request = Request(url, headers={"User-Agent": "cs2-demo-analyzer/faceit-import"})
    try:
        with urlopen(request, timeout=DOWNLOAD_TIMEOUT) as response, raw_path.open("wb") as output:
            shutil.copyfileobj(response, output, length=1024 * 1024)
    except HTTPError as exc:
        raw_path.unlink(missing_ok=True)
        detail = exc.read().decode("utf-8", errors="replace")
        raise FaceitApiError(f"Demo download HTTP {exc.code}: {detail[:300]}") from exc
    except URLError as exc:
        raw_path.unlink(missing_ok=True)
        raise FaceitApiError(f"Demo download failed: {exc.reason}") from exc

    if raw_path.suffix.lower() not in {".gz", ".zst"}:
        return raw_path

    fd, dem_name = tempfile.mkstemp(prefix="faceit_demo_", suffix=".dem")
    os.close(fd)
    dem_path = Path(dem_name)

    try:
        if raw_path.suffix.lower() == ".gz":
            with gzip.open(raw_path, "rb") as compressed, dem_path.open("wb") as output:
                shutil.copyfileobj(compressed, output, length=1024 * 1024)
        else:
            try:
                import zstandard as zstd
            except Exception as exc:
                raise FaceitApiError("FACEIT returned .dem.zst. Install zstandard from requirements.txt.") from exc

            decompressor = zstd.ZstdDecompressor()
            with raw_path.open("rb") as compressed, dem_path.open("wb") as output:
                decompressor.copy_stream(compressed, output)
    finally:
        raw_path.unlink(missing_ok=True)

    return dem_path


def download_demo_to_temp(resource_url: str) -> tuple[Path, str]:
    if not resource_url:
        raise FaceitApiError("Match has no demo_url.")

    download_url = signed_demo_url(resource_url)
    return _download_url_to_temp(download_url), download_url
