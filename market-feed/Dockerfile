FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production TZ=Asia/Kolkata
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.js ./
USER node
EXPOSE 3010
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3010/health || exit 1
CMD ["node", "server.js"]
