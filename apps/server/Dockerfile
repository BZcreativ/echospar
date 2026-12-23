# EchoSpar Voice & TAC Server (Node 22.13+ required by twilio-agent-connect@2.8.0)
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@12.6.0 --activate
WORKDIR /app

# Copy workspace manifests first for layer caching
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json

RUN pnpm install --frozen-lockfile --filter @echospar/server...

# Copy source
COPY packages/shared packages/shared
COPY apps/server apps/server

ENV NODE_ENV=production
ENV PORT=8000
ENV HOST=0.0.0.0
EXPOSE 8000

# Run node directly so it receives the shutdown signal itself
WORKDIR /app/apps/server
CMD ["node", "--import", "tsx", "src/index.ts"]
