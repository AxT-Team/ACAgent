# syntax=docker/dockerfile:1

FROM --platform=$BUILDPLATFORM node:22-alpine AS web
WORKDIR /src/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
COPY internal/server/i18n/en-US.json /src/internal/server/i18n/
RUN npm run build

FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS
ARG TARGETARCH
ARG VERSION=dev
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=web /src/web/dist ./web/dist
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/acserver ./cmd/acserver

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S -g 10001 acserver \
    && adduser -S -D -H -u 10001 -G acserver acserver \
    && mkdir -p /data /etc/acserver \
    && chown acserver:acserver /data
COPY --from=build /out/acserver /usr/local/bin/acserver
COPY deploy/server.docker.yaml /etc/acserver/config.yaml
USER acserver
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["acserver", "-config", "/etc/acserver/config.yaml"]
