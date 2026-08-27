FROM node:20-alpine AS deps
WORKDIR /app
COPY server/package.json server/package-lock.json* ./
RUN if [ -f package-lock.json ]; then \
      npm ci --omit=dev; \
    else \
      npm install --omit=dev; \
    fi && npm cache clean --force

FROM node:20-alpine AS runner
RUN apk add --no-cache ffmpeg
RUN addgroup -g 1001 -S talkuser && \
    adduser  -u 1001 -S -G talkuser -H -D talkuser
WORKDIR /app
RUN mkdir -p /app/uploads /app/client && \
    chown -R talkuser:talkuser /app
COPY --from=deps --chown=talkuser:talkuser /app/node_modules ./node_modules
COPY --chown=talkuser:talkuser server/server.js     ./
COPY --chown=talkuser:talkuser server/lib           ./lib
COPY --chown=talkuser:talkuser server/swagger       ./swagger
COPY --chown=talkuser:talkuser server/package.json  ./
USER talkuser
EXPOSE 8080
CMD ["node", "server.js"]
