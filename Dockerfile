FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 \
    PATH="/opt/engine/bin:${PATH}"
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg python3 python3-venv tini \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/engine \
    && /opt/engine/bin/python -m pip install --no-cache-dir \
       'yt-dlp[default,curl-cffi]==2026.12.12' 'yt-dlp-ejs==0.9.0' 'curl-cffi==0.17.1'
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json server.js ./
COPY server/src ./server/src
COPY public ./public
USER node
RUN yt-dlp --version && ffmpeg -version >/dev/null && ffprobe -version >/dev/null \
    && node --input-type=module -e "import {hasYtDlp,hasFfmpeg} from './server.js'; if (!hasYtDlp() || !hasFfmpeg()) process.exit(1)"
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=15s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>r.json()).then(h=>process.exit(h.engine&&h.ffmpeg?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "-g", "--"]
CMD ["node", "server.js"]
