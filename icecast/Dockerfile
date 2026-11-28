FROM debian:13-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0
ENV DEBIAN_FRONTEND=noninteractive
# Debian fixes newer than the base image. APT_REFRESH (the ISO week, set by the deploy task)
# makes this layer rerun once a week instead of staying cached.
ARG APT_REFRESH
RUN : "$APT_REFRESH" && apt-get update && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends icecast2 gettext-base \
    && rm -rf /var/lib/apt/lists/*
COPY icecast.xml.template /etc/icecast2/icecast.xml.template
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
EXPOSE 8000
ENTRYPOINT ["/entrypoint.sh"]
