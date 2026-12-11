FROM node:20-alpine
RUN npm install -g lintbase-mcp@0.2.2
ENTRYPOINT ["lintbase-mcp"]
