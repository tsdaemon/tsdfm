FROM savonet/liquidsoap:v2.4.x-latest
# Debian fixes newer than the base image. APT_REFRESH (the ISO week, set by the deploy task)
# makes this layer rerun once a week instead of staying cached.
ARG APT_REFRESH
USER root
RUN : "$APT_REFRESH" && apt-get update && apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/*
USER liquidsoap
COPY radio.liq /radio.liq
CMD ["/radio.liq"]
