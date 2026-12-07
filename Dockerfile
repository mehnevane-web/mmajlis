FROM node:22-alpine
WORKDIR /app
COPY . .
ENV DATA_DIR=/app/data HTTPS_PORT=0
VOLUME /app/data
EXPOSE 3000
CMD ["node", "server.js"]
