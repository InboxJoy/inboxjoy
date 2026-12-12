FROM debian:bookworm-slim

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends spamassassin ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --system --no-create-home --shell /usr/sbin/nologin spamd

USER spamd
EXPOSE 783
CMD ["spamd", "--foreground", "--listen", "0.0.0.0", "--port", "783", "--nouser-config", "--username", "spamd", "--max-children", "1"]
