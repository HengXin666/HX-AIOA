# 群消息存储服务 (#1649): 在仓库根目录 docker build -f services/ev-store/Dockerfile -t hx-aioa-ev-store .
FROM node:22-slim AS build
WORKDIR /app
COPY protocol/src protocol/src
COPY server/src server/src
COPY services/ev-store/src services/ev-store/src
RUN corepack enable && pnpm dlx esbuild@0.28.2 services/ev-store/src/main.ts --bundle --platform=node --format=esm --target=node22 --alias:@hx-aioa/protocol=./protocol/src/index.ts --outfile=ev-store.mjs

FROM node:22-slim
WORKDIR /app
COPY --from=build /app/ev-store.mjs ./
ENV EV_STORE_DIR=/data EV_STORE_PORT=8787 NODE_NO_WARNINGS=1
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:'+process.env.EV_STORE_PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "ev-store.mjs"]
