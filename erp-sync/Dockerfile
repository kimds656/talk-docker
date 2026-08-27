FROM node:20-alpine

RUN apk add --no-cache tzdata
ENV TZ=Asia/Seoul

WORKDIR /app

COPY package.json ./
RUN npm install --production && npm cache clean --force

COPY sync.js cron.js ./

CMD ["node", "cron.js"]
