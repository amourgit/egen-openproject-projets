# syntax=docker/dockerfile:1.7
# Edge in front of OpenProject (nginx): proxy, EGEN declaration, embedding headers, collaboration websocket.
# Build context: deploy/egen/edge. The build fails here, not at first start, if the configuration is invalid.
ARG NGINX_VERSION=1.31-alpine
FROM nginx:${NGINX_VERSION}
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY embed.conf.default /etc/nginx/snippets/egen-embed.conf
COPY sso/ /usr/share/nginx/egen-sso/
COPY --chmod=755 egen-guard.sh /docker-entrypoint.d/45-egen-guard.sh
ENV EGEN_CORE_ROUTE=projets \
    EGEN_GUARD_DEFAULT_EXCLUDE="/oauth/ /login/omniauth /auth/" \
    EGEN_GUARD_OUT=/usr/share/nginx/egen-sso/egen-guard.js
RUN /docker-entrypoint.d/45-egen-guard.sh
COPY egen-config.json.template /usr/share/egen/egen-config.json.template
COPY --chmod=755 40-egen-embed.sh /docker-entrypoint.d/40-egen-embed.sh
RUN mkdir -p /usr/share/nginx/egen /etc/nginx/egen \
 && EGEN_FRAME_ANCESTORS="https://core.example.org http://localhost:8080" EGEN_PUBLIC_URL="https://projets.example.org" \
    /docker-entrypoint.d/40-egen-embed.sh \
 && nginx -t \
 && /docker-entrypoint.d/40-egen-embed.sh \
 && nginx -t \
 && rm -rf /usr/share/nginx/egen/*
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=5 \
  CMD wget -qO- http://127.0.0.1/health_checks/default >/dev/null || exit 1
