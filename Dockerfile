FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js world.js ./
COPY public ./public

# The altitude and today's country totals are saved here. Mount a volume on
# /app/data, or the boulder starts again from 0 m after every deploy.
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME /app/data

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/healthz || exit 1

# node directly (not npm start), so the stop signal reaches the server and it
# saves before it exits.
CMD ["node", "server.js"]
