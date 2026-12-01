FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY src ./src

RUN mkdir /data && chown node:node /data
VOLUME /data
USER node

EXPOSE 8000
ENTRYPOINT ["node", "src/server.js", "-d", "/data/db.sqlite"]
