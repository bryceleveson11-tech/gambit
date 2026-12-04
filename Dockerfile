FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends stockfish ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY . .

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    STOCKFISH_PATH=/usr/games/stockfish \
    ENGINE_THREADS=2 \
    ENGINE_HASH=64

EXPOSE 4174

CMD ["node", "server.mjs"]
