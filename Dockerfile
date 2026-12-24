FROM docker.io/library/node:24-bookworm-slim
WORKDIR /opt/browseriq
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY apps/mcp-server/package.json ./apps/mcp-server/
COPY packages/shared/package.json ./packages/shared/
COPY packages/security/package.json ./packages/security/
RUN npm ci --workspace=@browseriq/mcp-server --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force
COPY apps/mcp-server/src/ ./apps/mcp-server/src/
COPY packages/shared/src/ ./packages/shared/src/
COPY packages/security/src/ ./packages/security/src/
USER node
EXPOSE 8080
CMD ["node", "apps/mcp-server/src/main.ts"]
