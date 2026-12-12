"""Files a DJ uploads: stored outside the library, played by local path, never sent to Navidrome."""

import io
import os
import time
import wave

import httpx
import pytest
from helpers import FakeLiquidsoap, drain, make_room, track
from test_cover_art import api  # noqa: F401 - fixture

from tsdfm.state import User
from tsdfm.uploads import UploadRejected, UploadStore


def wav(seconds=2):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(8000)
        w.writeframes(b"\0\0" * 8000 * seconds)
    return buf.getvalue()


async def chunks(data):
    yield data


@pytest.fixture
def store(tmp_path):
    return UploadStore(tmp_path / "uploads", "/clips/uploads", max_file_bytes=100_000)


async def test_saved_file_becomes_a_track(store):
    result = await store.save(chunks(wav()), "Some Band - A_Song.exe")
    assert (result["artist"], result["title"], result["duration"]) == ("Some Band", "A Song", 2)
    assert store.exists(result["id"])
    # Our own name with a type taken from the content, not the browser's file name.
    assert store.uri(result["id"]).startswith("/clips/uploads/")
    assert result["id"].endswith(".wav")


async def test_bad_files_are_refused_and_leave_nothing(store):
    for data in (b"", b"<html>not audio</html>" * 100, b"MZ" + b"\0" * 5000):
        with pytest.raises(UploadRejected) as exc:
            await store.save(chunks(data), "x.mp3")
        assert exc.value.status == 415
    with pytest.raises(UploadRejected) as exc:
        await store.save(chunks(wav(30)), "big.wav")
    assert exc.value.status == 413
    assert list(store.dir.iterdir()) == []


@pytest.mark.parametrize("bad", ["upload:../../etc/passwd", "upload:", "upload:" + "a" * 32 + ".sh",
                                 "upload:" + "a" * 32 + ".mp3\nqueue.skip"])
def test_forged_ids_never_become_paths(store, bad):
    assert not store.exists(bad)
    with pytest.raises(ValueError):
        store.uri(bad)


async def test_prune_keeps_queued_and_fresh_files(store):
    old, queued, fresh = [(await store.save(chunks(wav()), "a.wav"))["id"] for _ in range(3)]
    for track_id in (old, queued):
        path = store.dir / track_id.removeprefix("upload:")
        os.utime(path, (time.time() - 2 * 86400,) * 2)
    store.prune({queued})
    assert [store.exists(i) for i in (old, queued, fresh)] == [False, True, True]


async def test_room_plays_an_upload_without_telling_navidrome(store):
    saved = await store.save(chunks(wav()), "a.wav")
    fake = FakeLiquidsoap()
    room, _ = make_room(fake, uploads=store)
    await room.add_user(User(id="u1", name="Ann"))
    await room.step_up("u1")
    await room.add_track("u1", track(navidrome_id=saved["id"]))
    assert fake.pushed[0][0] == store.uri(saved["id"])
    assert room.uploads_in_use() == {saved["id"]}

    await room._sync_once()
    await room.vote_like("u1")
    await room.toggle_favorite("u1")
    assert store.exists(saved["id"])
    fake.finish_track()
    await room._sync_once()
    await drain(room)
    assert not store.exists(saved["id"])  # one-off: listed in the history, file gone
    assert room.play_history[-1]["navidrome_id"] == saved["id"]
    assert room.track_stats == {}
    nav = room.navidrome
    assert (nav.scrobbled, nav.stars, nav.set_ratings) == ([], [], [])


async def test_endpoint(api, store, monkeypatch):  # noqa: F811
    from tsdfm import main
    monkeypatch.setattr(main, "uploads", store)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api), base_url="https://radio.test") as client:
        assert (await client.post("/api/upload?name=a.wav", content=wav())).status_code == 401
        assert not store.dir.exists()
        await client.post("/api/session", json={"invite": "test-invite"})
        response = await client.post("/api/upload?name=a.wav", content=wav())
        assert response.status_code == 200 and store.exists(response.json()["id"])
        response = await client.post("/api/upload?name=a.mp3", content=b"nope")
        assert response.status_code == 415 and "audio file" in response.json()["error"]
