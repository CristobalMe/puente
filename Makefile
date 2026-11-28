.PHONY: up down reset logs test test-api test-app migrate seed shell-api psql app lan

up:            ## Build and start db + api
	docker compose up --build

down:          ## Stop containers (keeps data)
	docker compose down

reset:         ## Stop and wipe database + node_modules volumes
	docker compose down -v

logs:
	docker compose logs -f api

test: test-api test-app

test-api:      ## vitest against the compose Postgres (puente_test)
	docker compose run --rm api sh -c "npm run typecheck && npm test"

test-app:      ## tsc + crypto/QR unit tests (runs on the host)
	cd app && npm run typecheck && npm test

migrate:
	docker compose run --rm migrate

seed:
	docker compose run --rm api npm run seed

shell-api:
	docker compose exec api sh

psql:
	docker compose exec db psql -U puente puente

app:           ## Expo dev server (scan the QR with a development build)
	cd app && npx expo start

lan:           ## Print the URL a phone on your Wi-Fi should use as "Servidor"
	@echo "http://$$(ipconfig getifaddr en0 2>/dev/null || hostname -I | awk '{print $$1}'):8000"
