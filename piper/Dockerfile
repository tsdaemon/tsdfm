# Local, self-hosted text-to-speech for DJ breaks. No API key, no per-use cost.
# Speaks a plain HTTP endpoint: POST / with the text body -> WAV.
#
# Uses the standalone Piper *binary* (bundles its own phonemizer + onnxruntime) rather
# than `pip install piper-tts`, whose piper-phonemize dependency has no working wheel on
# current Python. A ~20-line Flask wrapper shells out to it.
#
# Wolfi (Chainguard), glibc as onnxruntime needs: the -dev image fetches Piper, the voice and
# Flask; the runtime image has Python and its libraries only, no shell or package manager.
#
FROM cgr.dev/chainguard/python:latest-dev AS build
USER root

ARG PIPER_VERSION=2023.11.14-2
ARG PIPER_VOICE=uk_UA-oleksa-high
# The images are rebuilt on their own, so a changed download must fail the build. Only the default
# voice and x86_64 are checked.
ARG PIPER_SHA256_x86_64=a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992
ARG VOICE_SHA256=e5524d8d6b3685abd6daa616edae22c782b1eaa1541c0e5922183cf5f2d155b7
ARG VOICE_JSON_SHA256=296374263ad11d2c6c187a9e4cedf72a5b7ba3ddfc438da5eb8bf32fda3ede42

# pip and setuptools leave the venv: install-time tools only, and setuptools' CVEs would ship.
RUN python -m venv /venv && /venv/bin/pip install --no-cache-dir flask==3.0.3 \
    && /venv/bin/pip uninstall -y -q setuptools pip

# Piper binary, matched to the build platform's architecture (Piper's names are uname -m's).
RUN set -eux; \
    wget -qO /tmp/piper.tar.gz \
      "https://github.com/rhasspy/piper/releases/download/${PIPER_VERSION}/piper_linux_$(uname -m).tar.gz"; \
    if [ "$(uname -m)" = x86_64 ]; then echo "${PIPER_SHA256_x86_64}  /tmp/piper.tar.gz" | sha256sum -c -; fi; \
    tar -xzf /tmp/piper.tar.gz -C /opt; \
    rm /tmp/piper.tar.gz

# Voice model (two files) baked in, so the container needs no network at runtime. The
# HF path is derived from the PIPER_VOICE name (<lang>-<name>-<quality>), so overriding
# the build arg is enough to switch voices.
RUN set -eux; \
    mkdir -p /voices; cd /voices; \
    v="${PIPER_VOICE}"; \
    lang="${v%%-*}"; rest="${v#*-}"; name="${rest%-*}"; qual="${rest##*-}"; fam="${lang%%_*}"; \
    base="https://huggingface.co/rhasspy/piper-voices/resolve/main/${fam}/${lang}/${name}/${qual}"; \
    wget -q "${base}/${v}.onnx"; \
    wget -q "${base}/${v}.onnx.json"; \
    if [ "$v" = uk_UA-oleksa-high ]; then \
      echo "${VOICE_SHA256}  ${v}.onnx" | sha256sum -c -; \
      echo "${VOICE_JSON_SHA256}  ${v}.onnx.json" | sha256sum -c -; \
    fi

FROM cgr.dev/chainguard/python:latest
ARG PIPER_VOICE=uk_UA-oleksa-high
ENV PIPER_VOICE=${PIPER_VOICE}
ENV LD_LIBRARY_PATH=/opt/piper
COPY --from=build /venv /venv
COPY --from=build /opt/piper /opt/piper
COPY --from=build /voices /voices
COPY server.py /server.py
EXPOSE 5000
ENTRYPOINT []
CMD ["/venv/bin/python", "/server.py"]
