# ClinVox: zero-dependency Node.js app. No npm install, no build step, no secret keys needed.
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

# Every root-level module server.js imports must be listed here (test/docker.test.js checks it).
COPY package.json server.js server-speech.js ./
COPY public ./public

# Clinic data (queue + prescriptions) is kept in /app/data: mount a volume there so it survives updates.
RUN mkdir -p /app/data && chown node:node /app/data
ENV DATA_DIR=/app/data

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "const tls = Boolean(process.env.TLS_CERT); if (tls) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; fetch((tls ? 'https' : 'http') + '://127.0.0.1:' + (process.env.PORT || 3000) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "server.js"]
