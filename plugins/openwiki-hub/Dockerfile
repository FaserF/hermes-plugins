FROM node:26-alpine@sha256:df75aada7d777a1df91caffb68473c444bd6c9704280d878e6d66b4f638a58d3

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
