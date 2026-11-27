settings.log.stdout.set(true)
settings.log.level.set(3)
settings.server.telnet.set(true)
settings.server.telnet.bind_addr.set("0.0.0.0")
settings.server.telnet.port.set(1234)

queue = request.queue(id="queue")
silence = blank(duration=5.)
radio = fallback(track_sensitive=false, [queue, silence])

# Every listener costs this much upload, so it's tunable: 320 sounds close enough to
# the source for a small private room, but drop it if the connection struggles.
bitrate = int_of_string(environment.get(default="320", "STREAM_BITRATE"))
log.important("Streaming at #{bitrate} kbps")

icecast_port = int_of_string(environment.get(default="6491", "ICECAST_PORT"))

icecast_password = environment.get("ICECAST_SOURCE_PASSWORD")

output.icecast(
  %mp3(bitrate=bitrate),
  host="icecast",
  port=icecast_port,
  password=icecast_password,
  mount="radio.mp3",
  name="tsdfm",
  description="Self-hosted friends radio",
  radio
)

# Opt-in lossless mount for the frontend's HQ toggle - the same `radio` source encoded a
# second time, so both mounts carry the same program in lockstep. ~3-5x the upload of
# the MP3 per listener, and only lossless when the source file was: everything is
# decoded to PCM first, so an MP3 in the library just gets bigger. Ogg because that's
# the container browsers will play FLAC from over a live HTTP stream; Safari can't,
# which is why /radio.mp3 stays the default.
output.icecast(
  %ogg(%flac(samplerate=44100, channels=2, bits_per_sample=16, compression=5)),
  host="icecast",
  port=icecast_port,
  password=icecast_password,
  mount="radio.flac",
  name="tsdfm (lossless)",
  description="Self-hosted friends radio",
  radio
)
