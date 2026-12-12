"""Audio files a DJ uploads from their own computer, for the odd track Navidrome lacks.

A file lives on the clips volume the liquidsoap container also mounts, so the room plays it
by local path, like a DJ break. Its track id is "upload:<name>", where <name> is generated
here: ids come back from the browser, so anything that doesn't match ID_RE is never turned
into a path.
"""

import asyncio
import logging
import re
import time
from pathlib import Path
from typing import AsyncIterator, Optional
from uuid import uuid4

import mutagen
from mutagen.flac import FLAC
from mutagen.mp3 import MP3
from mutagen.mp4 import MP4
from mutagen.oggopus import OggOpus
from mutagen.oggvorbis import OggVorbis
from mutagen.wave import WAVE

logger = logging.getLogger("uploads")

PREFIX = "upload:"
TYPES = {MP3: "mp3", MP4: "m4a", OggVorbis: "ogg", OggOpus: "opus", FLAC: "flac", WAVE: "wav"}
ID_RE = re.compile(r"upload:([0-9a-f]{32}\.(?:mp3|m4a|ogg|opus|flac|wav))")


class UploadRejected(ValueError):
    """The message is shown to the DJ as is."""

    def __init__(self, message: str, status: int = 415):
        super().__init__(message)
        self.status = status


def is_upload(track_id: Optional[str]) -> bool:
    return bool(track_id) and track_id.startswith(PREFIX)


class UploadStore:
    def __init__(
        self,
        directory: Path,
        clips_dir: str,
        max_file_bytes: int = 60 * 1024 * 1024,
    ):
        self.dir = Path(directory)
        self.clips_dir = clips_dir.rstrip("/")
        self.max_file_bytes = max_file_bytes

    def exists(self, track_id: str) -> bool:
        match = ID_RE.fullmatch(track_id)
        return bool(match) and (self.dir / match[1]).is_file()

    def uri(self, track_id: str) -> str:
        """The path as liquidsoap sees it."""
        match = ID_RE.fullmatch(track_id)
        if not match:
            raise ValueError("not an upload id")
        return f"{self.clips_dir}/{match[1]}"

    async def save(self, chunks: AsyncIterator[bytes], filename: str) -> dict:
        """Store one file and return it as a queueable track."""
        self.dir.mkdir(parents=True, exist_ok=True)
        key = uuid4().hex
        part = self.dir / f"{key}.part"
        try:
            size = 0
            with part.open("wb") as out:
                async for chunk in chunks:
                    size += len(chunk)
                    if size > self.max_file_bytes:
                        raise UploadRejected(
                            f"The file is too big (over {self.max_file_bytes // (1024 * 1024)} MB).", 413)
                    out.write(chunk)
            ext, track = await asyncio.to_thread(_inspect, part, filename)
            part.replace(self.dir / f"{key}.{ext}")
        finally:
            part.unlink(missing_ok=True)
        return {"id": f"{PREFIX}{key}.{ext}", **track}

    def delete(self, track_id: str) -> None:
        match = ID_RE.fullmatch(track_id)
        if match:
            (self.dir / match[1]).unlink(missing_ok=True)

    def prune(self, in_use: set[str]) -> None:
        """Files are deleted once played; this catches the ones that never were - removed
        from a queue, or left by a crash. An hour covers an upload still being queued."""
        cutoff = time.time() - 3600
        try:
            for path in self.dir.iterdir():
                if f"{PREFIX}{path.name}" not in in_use and path.stat().st_mtime < cutoff:
                    path.unlink(missing_ok=True)
        except OSError:
            return


def _inspect(path: Path, filename: str) -> tuple[str, dict]:
    """The type comes from the content, never from the name the browser sent."""
    try:
        with path.open("rb") as f:
            audio = mutagen.File(f, easy=True)
    except mutagen.MutagenError:
        audio = None
    ext = next((e for cls, e in TYPES.items() if isinstance(audio, cls)), None)
    if ext is None or not audio.info.length or getattr(audio.info, "sketchy", False):
        raise UploadRejected("Not an audio file I can play (mp3, m4a, ogg, opus, flac, wav).")

    def tag(name: str) -> str:
        try:
            values = (audio.tags or {}).get(name)
        except (KeyError, ValueError):
            return ""
        return str(values[0]).strip() if isinstance(values, list) and values else ""

    stem = " ".join(Path(filename).stem.replace("_", " ").split())
    artist, dash, title = stem.partition(" - ")
    if not dash:
        artist, title = "", stem
    return ext, {
        "title": (tag("title") or title or "Untitled")[:200],
        "artist": (tag("artist") or artist or "Unknown")[:200],
        "duration": round(audio.info.length),
        "art_url": None,
    }
