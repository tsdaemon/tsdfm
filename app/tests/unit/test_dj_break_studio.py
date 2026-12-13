"""DjBreakStudio in isolation: the OpenRouter -> Piper -> file wiring, with both HTTP
hops stubbed."""

import array
import io
import json
import math
import wave

import httpx
import respx

from tsdfm.dj_break import DjBreakStudio, _louden, _spoken, _tidy, _written

OR = "https://openrouter.test/api/v1"
PIPER = "http://piper.test:5000"


def _studio(tmp_path, **kw):
    return DjBreakStudio(
        openrouter_url=OR,
        api_key="sk-test",
        models=["vendor/model-1", "vendor/model-2"],
        piper_url=PIPER,
        cache_dir=tmp_path,
        clips_dir="/clips",
        **kw,
    )


async def test_disabled_without_a_key(tmp_path):
    studio = _studio(tmp_path)
    studio.api_key = ""
    assert studio.enabled is False
    assert await studio.script_and_voice({"title": "X", "artist": "Y"}, None) is None


@respx.mock
async def test_writes_a_clip_and_reports_the_model(tmp_path):
    respx.post(f"{OR}/chat/completions").mock(
        return_value=httpx.Response(
            200,
            json={
                "model": "vendor/model-1",
                "choices": [{"message": {"content": '"That was a great one."'}}],
            },
        )
    )
    piper = respx.post(f"{PIPER}/").mock(
        return_value=httpx.Response(200, content=b"RIFFfakewav", headers={"content-type": "audio/wav"})
    )

    studio = _studio(tmp_path)
    clip = await studio.script_and_voice(
        {"title": "Song", "artist": "Band"}, {"title": "Next", "artist": "Other"}
    )

    assert clip is not None
    assert clip.model == "vendor/model-1"
    assert clip.text == "That was a great one."           # wrapping quotes stripped
    assert clip.path.startswith("/clips/") and clip.path.endswith(".wav")
    assert (tmp_path / clip.path.split("/")[-1]).read_bytes() == b"RIFFfakewav"
    # Piper was handed the spoken line, not JSON.
    assert piper.calls.last.request.content == b"That was a great one."


@respx.mock
async def test_models_rotate_per_call(tmp_path):
    respx.post(f"{OR}/chat/completions").mock(
        return_value=httpx.Response(
            200, json={"model": "echo", "choices": [{"message": {"content": "hi"}}]}
        )
    )
    respx.post(f"{PIPER}/").mock(return_value=httpx.Response(200, content=b"wav"))

    studio = _studio(tmp_path)
    await studio.script_and_voice({"title": "A", "artist": "x"}, None)
    await studio.script_and_voice({"title": "B", "artist": "x"}, None)

    sent = [
        r.request for r in respx.calls if r.request.url.path.endswith("chat/completions")
    ]
    import json

    assert json.loads(sent[0].content)["model"] == "vendor/model-1"
    assert json.loads(sent[1].content)["model"] == "vendor/model-2"


@respx.mock
async def test_chat_and_room_events_reach_the_prompt(tmp_path):
    route = respx.post(f"{OR}/chat/completions").mock(
        return_value=httpx.Response(
            200, json={"model": "m", "choices": [{"message": {"content": "line"}}]}
        )
    )
    respx.post(f"{PIPER}/").mock(return_value=httpx.Response(200, content=b"wav"))

    studio = _studio(tmp_path)
    await studio.script_and_voice(
        {"title": "Song", "artist": "Band"},
        None,
        {
            "events": ["Ann joined", "Bo left"],
            "chat": [{"user": "Ann", "text": "turn it up"}],
        },
    )

    import json

    sent = json.loads(route.calls.last.request.content)
    user_msg = sent["messages"][-1]["content"]
    assert "Ann joined; Bo left." in user_msg
    assert "Ann: turn it up" in user_msg


@respx.mock
async def test_piper_failure_returns_none_no_file(tmp_path):
    respx.post(f"{OR}/chat/completions").mock(
        return_value=httpx.Response(
            200, json={"model": "m", "choices": [{"message": {"content": "line"}}]}
        )
    )
    respx.post(f"{PIPER}/").mock(return_value=httpx.Response(503))

    studio = _studio(tmp_path)
    assert await studio.script_and_voice({"title": "A", "artist": "x"}, None) is None
    assert list(tmp_path.glob("*.wav")) == []


@respx.mock
async def test_openrouter_failure_returns_none(tmp_path):
    respx.post(f"{OR}/chat/completions").mock(return_value=httpx.Response(500))
    studio = _studio(tmp_path)
    assert await studio.script_and_voice({"title": "A", "artist": "x"}, None) is None


def test_prompt_file_overrides_default_and_strips_comments(tmp_path):
    p = tmp_path / "prompt.txt"
    p.write_text("# a note for humans\nBe brief. Cap: {max_words} words.\n")
    studio = _studio(tmp_path, prompt_file=p, max_words=25)
    prompt = studio._system_prompt()
    assert prompt == "Be brief. Cap: 25 words."

    p.unlink()
    assert "radio station" in studio._system_prompt()  # falls back to the built-in


def test_tidy_caps_a_runaway_response():
    long = " ".join(["word"] * 200)
    assert len(_tidy(long, 40).split()) <= 81
    assert _tidy('  "[laughs] hello there"  ', 40) == "hello there"


def test_voice_is_made_louder_without_clipping():
    rate = 22050
    # Quiet speech-like tone with one loud syllable: the peak leaves no room for plain gain.
    samples = [int((0.9 if rate < i < rate * 1.2 else 0.15) * 32767 * math.sin(i * 0.06))
               for i in range(rate * 2)]
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setparams((1, 2, rate, 0, "NONE", "NONE"))
        w.writeframes(array.array("h", samples).tobytes())
    with wave.open(io.BytesIO(_louden(buf.getvalue()))) as r:
        assert (r.getframerate(), r.getnframes()) == (rate, len(samples))
        out = array.array("h", r.readframes(r.getnframes()))
    quiet = slice(0, rate)
    assert max(out[quiet]) > 2 * max(samples[quiet])
    assert max(map(abs, out)) < 32767
    assert _louden(b"not a wav") == b"not a wav"


@respx.mock
async def test_the_model_is_told_who_is_really_in_the_room(tmp_path):
    route = respx.post(f"{OR}/chat/completions").mock(return_value=httpx.Response(
        200, json={"choices": [{"message": {"content": "Nice one."}}]}))
    respx.post(f"{PIPER}/").mock(return_value=httpx.Response(200, content=b"wav"))
    await _studio(tmp_path).script_and_voice(
        {"title": "X", "artist": "Y"}, None, {"people": ["Ann", "Bo"], "events": []})
    sent = json.loads(route.calls.last.request.content)["messages"][1]["content"]
    assert "The only listeners are: Ann, Bo." in sent
    assert "don't welcome anyone" in sent


@respx.mock
async def test_latin_names_are_shown_as_written_and_spoken_in_cyrillic(tmp_path):
    line = "Це була «{Drag|Дреґ}» гурту {Placebo|Плесібо}, а далі {AC/DC|Ей Сі Ді Сі}!"
    route = respx.post(f"{OR}/chat/completions").mock(return_value=httpx.Response(
        200, json={"choices": [{"message": {"content": line}}]}))
    piper = respx.post(f"{PIPER}/").mock(return_value=httpx.Response(200, content=b"wav"))
    prompt = tmp_path / "prompt.txt"
    prompt.write_text("Be brief.")
    clip = await _studio(tmp_path, prompt_file=prompt).script_and_voice(
        {"title": "Drag", "artist": "Placebo"}, None)
    assert clip.text == "Це була «Drag» гурту Placebo, а далі AC/DC!"
    assert piper.calls.last.request.content.decode() == (
        "Це була Дреґ гурту Плесібо, а далі Ей Сі Ді Сі!")
    # A custom prompt doesn't lose the language rules.
    system = json.loads(route.calls.last.request.content)["messages"][0]["content"]
    assert system.startswith("Be brief.") and "{Placebo|Плесібо}" in system


def test_spoken_text_has_nothing_piper_would_name():
    assert _spoken('"Цигарка" (наживо) / п\'ять & “шість”') == "Цигарка наживо п'ять і шість"
    assert _spoken("Ну… зʼїж #5 — так...") == "Ну. з'їж 5 — так."
    assert _spoken("без {пари") == _written("без {пари") == "без пари"
    # The length cap never leaves half of a {written|spoken} pair.
    assert _tidy("раз два {Black Sabbath|Блек Сабат}", 2) == "раз два."
