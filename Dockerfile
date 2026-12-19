# stage 1: install production dependencies only
FROM node:25-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# stage 2: the image that actually runs
FROM node:25-alpine
ENV NODE_ENV=production
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY migrations ./migrations
COPY public ./public

# pick up security fixes published for the base image since it was built
RUN apk upgrade --no-cache

# the running service only needs node, so drop the package managers that come
# with the base image. this removes their bundled dependencies from the image
# and keeps them out of the vulnerability scan
RUN rm -rf /usr/local/lib/node_modules/npm \
           /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

# the commit this image was built from, reported by /health
ARG GIT_SHA=dev
ENV APP_VERSION=$GIT_SHA

# run as the unprivileged user that ships with the base image
USER node

EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://localhost:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "src/server.js"]
