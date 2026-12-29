# Docker to serve the static Next.js frontend via nginx
FROM node:22.15-slim AS builder

# Copy frontend files
COPY frontend /frontend
WORKDIR /frontend

# Point frontend at the correct URL to communicate with the backend
RUN if ! grep -q "^NEXT_PUBLIC_BACKEND_URL=" /frontend/.env /frontend/.env.local 2>/dev/null; then \
    echo "NEXT_PUBLIC_BACKEND_URL=http://localhost:80" > /frontend/.env.local; \
fi

# Build frontend, placing files in /frontend/out
RUN corepack enable pnpm && pnpm install --frozen-lockfile
RUN pnpm run build

FROM nginx:1.31.9-alpine

# Copy our static site files into the directory that the nginx docker container consumes files from
COPY --from=builder /frontend/out /usr/share/nginx/html

# Copy nginx config
RUN rm /etc/nginx/conf.d/default.conf
COPY docker/nginx/nginx.conf /etc/nginx/conf.d
