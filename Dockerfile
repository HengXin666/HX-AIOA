# 自托管 (#1480): 同一份 server/ 跑在 workerd 上; 起法见 docs/deploy/docker.md
# 构建阶段照 .github/workflows/deploy.yml 出 Web 与静态资源, 再用 wrangler 的 dry-run 打成单文件 Worker
FROM node:22-bookworm-slim AS build
WORKDIR /src
ENV WRANGLER_SEND_METRICS=false CI=true
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN node tools/gen-docker-config.mjs --check
RUN node tools/probe-files.mjs copy server/public/ \
  && pnpm -C server exec esbuild ../cli/src/main.mjs --bundle --platform=node --format=esm --target=node22 --outfile=public/hxaioa.mjs
RUN echo '{"versions":[]}' > client/web/public/release-notes.json \
  && pnpm -C client/web build \
  && cp -r client/web/dist/. server/public/
RUN pnpm -C server exec wrangler deploy --dry-run --outdir /out && mkdir -p /data

# 运行阶段: 官方 workerd 镜像 (无 shell, 非 root, 入口是 workerd serve /app --socket-addr=http=*:8787)
FROM cloudflare/workerd:latest
COPY --from=build /out/index.js /app/worker/index.js
COPY --from=build /src/server/public /app/public
COPY server/wrangler.docker.json /app/wrangler.json
# 运行镜像没有 shell, 从构建阶段拷一个属主 65532 的空目录; 具名卷首次挂载继承它, 不用手动 chown
COPY --from=build --chown=65532:65532 /data /data
EXPOSE 8787
CMD ["--data-dir=/data", "--experimental"]
