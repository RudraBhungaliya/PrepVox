# One image for the API, the web app and migrations; docker-compose.yml picks the command.
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@11.1.2
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node . .
RUN pnpm install --frozen-lockfile
# Next.js fixes these two addresses at build time.
ARG API_URL=http://api:4000
ARG NEXT_PUBLIC_WS_URL=ws://127.0.0.1:4000
ENV API_URL=$API_URL NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL NEXT_TELEMETRY_DISABLED=1
RUN pnpm build
