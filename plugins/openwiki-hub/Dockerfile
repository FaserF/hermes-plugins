FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

RUN apk add --no-cache git openssh-client python3 make g++ curl

WORKDIR /app

COPY package.json ./
RUN npm install --legacy-peer-deps && npm install -g openwiki@0.7.2

COPY . .

ENV PORT=8095
ENV HOST=0.0.0.0
ENV OPENWIKI_HOME=/data
ENV OPENWIKI_TELEMETRY_DISABLED=1

EXPOSE 8095

CMD ["node", "server.js"]
