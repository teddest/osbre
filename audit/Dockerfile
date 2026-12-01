FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

WORKDIR /workspace
COPY entrypoint.sh /usr/local/bin/audit-entrypoint
RUN chmod 0555 /usr/local/bin/audit-entrypoint

USER 65532:65532
ENTRYPOINT ["/usr/local/bin/audit-entrypoint"]
