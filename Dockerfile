# Arduino compile service (arduino-cli + AVR core + IRremote / rc-switch).
# Deployed on Render (it sets PORT); works on any Docker host.
FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR=/usr/local/bin sh

# Run as the unprivileged "node" user (uid 1000) of this image.
USER node
ENV HOME=/home/node
WORKDIR /home/node/app

COPY --chown=node package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY --chown=node server ./server
COPY --chown=node scripts ./scripts
RUN npx tsx scripts/setup-arduino.mts

ENV PORT=7860
# Render routes outside traffic to the container, so listen on every interface here.
ENV COMPILE_HOST=0.0.0.0
EXPOSE 7860
CMD ["npx", "tsx", "server/compile-server.ts"]
