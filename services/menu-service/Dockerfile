# Build from the repo root: docker build -f services/menu-service/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /repo
COPY . .
RUN npm ci
RUN npm run build -w @stallcall/shared -w @stallcall/menu-service

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/menu-service/package.json services/menu-service/
RUN npm ci --omit=dev -w @stallcall/menu-service && npm cache clean --force
COPY --from=build /repo/packages/shared/dist packages/shared/dist
COPY --from=build /repo/services/menu-service/dist services/menu-service/dist
# The schema and migrations, applied when the service starts (see CMD).
COPY services/menu-service/prisma services/menu-service/prisma
COPY services/menu-service/prisma.config.ts services/menu-service/
COPY services/menu-service/public services/menu-service/public
USER node
WORKDIR /repo/services/menu-service
ENV PORT=4001
EXPOSE 4001
# Bring the database up to date, then start. (Free hosting has no separate
# step before a deploy; if a migration fails, the service doesn't start.)
CMD ["sh", "-c", "../../node_modules/.bin/prisma migrate deploy && exec node dist/index.js"]
