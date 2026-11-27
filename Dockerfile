# One image for both roles: MODE=api runs the web page and API, MODE=worker
# runs a worker. GitHub Actions builds it, tags it with the commit id and
# pushes it to Amazon ECR.
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY public ./public
COPY samples ./samples

# Never run as root inside the container.
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
