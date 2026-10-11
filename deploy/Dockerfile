FROM node:22-alpine AS web
WORKDIR /src/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=web /src/web/dist ./web/dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/acserver ./cmd/acserver

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata
COPY --from=build /out/acserver /usr/local/bin/acserver
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["acserver", "-config", "/etc/acserver/config.yaml"]
