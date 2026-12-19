#!/usr/bin/env bash
# Checks tsdfm's four images together before they are published: Liquidsoap streams to Icecast,
# Piper speaks, and the app starts and answers. Throwaway containers, no real settings.
#   test-images.sh <image prefix> [<tag>]      e.g. ghcr.io/tsdaemon/tsdfm- latest
set -euo pipefail
prefix=${1:?usage: test-images.sh <image prefix> [<tag>]} tag=${2:-latest}
net=tsdfm-test-$$
run() { local name=$1; shift; docker run -d --name "$net-$name" --network "$net" --network-alias "$name" "$@" >/dev/null; }
cleanup() {
  status=$?
  if ((status)); then for c in $(docker ps -aq --filter "name=$net-"); do docker logs --tail 25 "$c" 2>&1; done; fi
  docker ps -aq --filter "name=$net-" | xargs -r docker rm -fv >/dev/null
  docker network rm "$net" >/dev/null
}
docker network create "$net" >/dev/null
trap cleanup EXIT

run icecast -e ICECAST_SOURCE_PASSWORD=test -e ICECAST_RELAY_PASSWORD=test -e ICECAST_ADMIN_PASSWORD=test \
  -e ICECAST_HOSTNAME=localhost -e ICECAST_PORT=6491 -e ICECAST_AUTH_URL=http://app:8080/api/stream-auth "${prefix}icecast:$tag"
sleep 2
run liquidsoap -e ICECAST_SOURCE_PASSWORD=test -e ICECAST_PORT=6491 "${prefix}liquidsoap:$tag"
run piper "${prefix}piper:$tag"
run app -e NAVIDROME_URL=http://navidrome.invalid -e NAVIDROME_USERNAME=test -e NAVIDROME_PASSWORD=test \
  -e ICECAST_STREAM_URL=http://localhost/radio.mp3 -e INVITE_TOKEN=test -e LIQUIDSOAP_HOST=liquidsoap \
  -e LIQUIDSOAP_PORT=1234 -e OPENROUTER_API_KEY=test -e STATE_PATH=/tmp/state.json -e PIPER_URL=http://piper:5000 "${prefix}app:$tag"

docker exec -i "$net-app" python - <<'PY'
import time, urllib.request

def get(url, data=None):
    return urllib.request.urlopen(urllib.request.Request(url, data=data), timeout=30).read()

def wait(what, check, seconds=60):
    for _ in range(seconds):
        try:
            if check():
                print("ok:", what)
                return
        except Exception as e:
            last = e
        else:
            last = "not yet"
        time.sleep(1)
    raise SystemExit(f"FAILED: {what}: {last}")

wait("Liquidsoap streams to Icecast", lambda: b"radio.mp3" in get("http://icecast:6491/status-json.xsl"))
wait("Piper speaks", lambda: get("http://piper:5000/", "Привіт, це перевірка.".encode())[:4] == b"RIFF")
wait("the app serves its page", lambda: b"<html" in get("http://127.0.0.1:8080/").lower())
PY
sleep 3
[[ $(docker ps -q --filter "name=$net-" | wc -l) == 4 ]] || { echo "a container stopped" >&2; exit 1; }
echo "images OK"
