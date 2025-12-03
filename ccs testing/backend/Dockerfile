FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
# create uploads folder
RUN mkdir -p /app/../uploads
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
