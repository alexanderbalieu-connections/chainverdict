FROM node:24.22.1-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY main.mjs reorder.mjs ./
COPY .actor/input.json .actor/input.json
USER node
CMD ["node","main.mjs"]
