FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
RUN npm run build
ENV NODE_ENV=production
ENV CLOUDBASE_INLINE_QUEUE=1
ENV CLOUDBASE_NATIVE=1
ENV CLOUDBASE_STORAGE_BUCKET=ghost-studio
EXPOSE 8080
CMD ["node", "cloudbase/server.mjs"]
