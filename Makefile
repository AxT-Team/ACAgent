VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
LDFLAGS := -s -w -X main.version=$(VERSION)

.PHONY: proto web build test lint fmt fmt-check

proto:
	protoc --go_out=. --go_opt=module=github.com/AxT-Team/ACAgent proto/acagent.proto

web:
	cd web && npm ci && npm run build

build:
	CGO_ENABLED=0 go build -trimpath -ldflags "$(LDFLAGS)" -o bin/acserver ./cmd/acserver
	CGO_ENABLED=0 go build -trimpath -ldflags "$(LDFLAGS)" -o bin/acagent ./cmd/acagent

test:
	go test ./...

lint:
	go vet ./...
	./scripts/check-agent-imports.sh
	cd web && npm run lint

fmt:
	gofmt -w .

fmt-check:
	test -z "$$(gofmt -l .)"
