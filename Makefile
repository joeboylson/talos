.PHONY: dev down logs desktop talos deploy-check screenshots page-tests live-sessions workers-guard managers-guard email-test sdk-check example live-examples check-modules server-image security install typecheck test test-db

# AWS Graviton (arm64) is cheaper than x86 and matches Apple silicon.
SERVER_PLATFORM ?= linux/arm64

# Starts the AWS emulator and talos-server in Docker, then runs talos here.
# Ctrl-C stops talos; `make down` stops the rest.
dev: node_modules .env
	docker compose up --build --detach --wait
	cd talos && bun run dev

down:
	docker compose down

logs:
	docker compose logs --follow talos-server

# Opens the desktop app on the server's page. Run `make dev` first.
desktop: node_modules .env
	cd talos-desktop && bun run dev

# `make talos <command>` runs any talos command from here, like
# `make talos folders add ~/code/x`. Plain `make talos`
# connects (and restarts on each save), for when the server is already up.
# The words after `talos` would otherwise be read as make targets, so they're
# turned into targets that do nothing.
ifeq (talos,$(firstword $(MAKECMDGOALS)))
  TALOS_ARGS := $(wordlist 2,$(words $(MAKECMDGOALS)),$(MAKECMDGOALS))
  $(eval $(TALOS_ARGS):;@:)
endif

talos: node_modules .env
ifeq ($(TALOS_ARGS),)
	cd talos && bun run dev
else
	@bun --env-file=.env talos/src/index.ts $(TALOS_ARGS)
endif

# Checks talos-sessions with real Claude Code sessions, in a throwaway talos
# folder: statuses, decisions and answers, permission prompts, send now,
# handoffs, and what a hostile session can try. Costs real Claude turns, so it isn't part of test.
live-sessions: node_modules
	bun dev/sessions/live.ts

# Checks that workers (talos-workers) stay in their folder on the pinned Claude
# Code: a fake note outside a throwaway folder can't be read or written by
# read and edit workers, and an edit worker can write inside. Run it when the
# pinned version changes. Costs a few small Claude turns, so it isn't part of test.
workers-guard: node_modules
	bun dev/workers-guard.ts

# Checks that a manager session stays a manager on the pinned Claude Code: one
# real manager session (haiku), on a throwaway board served from memory, in a
# scratch folder with its own talos home, is asked to run another command,
# write outside its folder, write inside it with nothing claimed and claim a
# task outside its scope; each must be tried and refused. Run it when the pinned version changes. Costs a few haiku
# turns, so it isn't part of test.
managers-guard: node_modules
	bun dev/managers-guard.ts

# Runs email triage on a fake mailbox (a scratch folder of made-up emails,
# never a real mail account) through the board alone: real workers sort, draft
# and review, Joe's approve goes through the signed-in page route, and send is
# a sandboxed command; an in-memory board and a scratch talos home. Costs some
# haiku and sonnet turns, so it isn't part of test.
email-test: node_modules
	bun dev/email-test.ts

# Checks the headless stream against Anthropic's Agent SDK: the SDK drives the
# fake Claude Code the tests use, and talos's input lines are compared with the
# SDK's. Its own packages, without the SDK's bundled Claude Code; no model.
sdk-check:
	cd dev/sessions/sdk && bun install --omit optional --frozen-lockfile && ../../../node_modules/.bin/tsc --noEmit -p . && bun check.ts

# Every module's examples, by name: talos/src/talos-*/examples/<name> and
# talos-server/src/talos-*/examples/<name>. Found by their main.ts, so kit/ (the
# examples' helpers) and git-ignored leftovers of a renamed module don't count.
EXAMPLE_FOLDERS = $(patsubst %/main.ts,%,$(wildcard talos/src/talos-*/examples/*/main.ts talos-server/src/talos-*/examples/*/main.ts))
EXAMPLE_NAMES = $(notdir $(EXAMPLE_FOLDERS))

# Runs any module's example (EXAMPLE=<name>) in this terminal. Examples that
# cost something take MODE=record to save the run, MODE=replay to play it back.
example: node_modules
	@test -n "$(EXAMPLE)" || (echo "EXAMPLE=<name>, one of: $(EXAMPLE_NAMES)" && exit 1)
	@test -n "$(filter %/$(EXAMPLE),$(EXAMPLE_FOLDERS))" || (echo "no example called $(EXAMPLE); one of: $(EXAMPLE_NAMES)" && exit 1)
	bun $(firstword $(filter %/$(EXAMPLE),$(EXAMPLE_FOLDERS)))/main.ts

# Runs every example's live check (only examples that cost something have one,
# like talos-sessions' against real Claude). LIVE_ONLY=<name> runs one;
# MODE=record saves each run.
live-examples: node_modules
	@ran=0; for check in $(wildcard $(addsuffix /live-check.ts,$(EXAMPLE_FOLDERS))); do \
	  case "$$check" in *"$(LIVE_ONLY)"*) ran=1; bun "$$check" || exit 1;; esac; \
	done; \
	if [ $$ran = 0 ]; then echo "no example matches LIVE_ONLY=$(LIVE_ONLY)"; exit 1; fi

# Every module's own check: typecheck alone, its tests and its examples'.
# MODULE=<name> runs one. make test runs them all too.
check-modules: node_modules
	sh dev/check-modules.sh

# Retakes every screen of the page into docs/screenshots/, under fixed names,
# from a throwaway server with made-up data (its own ports; the real dev setup
# is left alone). Needs Playwright's Chromium once: bunx playwright@1.62.0 install chromium
screenshots: PAGE_SCRIPT = dev/screenshots/take-screenshots.ts

# Clicks and moves through the page in a real browser, on the same throwaway
# server as the screenshots (so not while those run), with a made-up machine
# and no Claude. Needs Docker and Playwright's Chromium, so it isn't part of test.
page-tests: PAGE_SCRIPT = dev/page-tests/run.ts

# The script gets 10 minutes: one stuck waiting on the page or a socket would
# otherwise hang make for good. perl's alarm, since macOS has no `timeout`.
PAGE_SCRIPT_LIMIT_S = 600

screenshots page-tests: node_modules
	@trap 'docker compose -p talos-screenshots down -v >/dev/null 2>&1' EXIT; \
	docker compose -p talos-screenshots -f docker-compose.yml -f dev/screenshots/compose.override.yml up --build --detach --wait >/dev/null && \
	AWS_ENDPOINT_URL=https://localhost:9497 AWS_REGION=us-east-1 NODE_TLS_REJECT_UNAUTHORIZED=0 perl -e 'alarm shift; exec @ARGV or die "$$!\n"' $(PAGE_SCRIPT_LIMIT_S) bun $(PAGE_SCRIPT)

# The deploy's checks (deploy/buildspec.yml's pre-build), in Linux as root in
# Docker, as the deploy runs them. Catches what only fails there before a push.
deploy-check:
	sh dev/deploy-check/check.sh

# Builds the container that goes on AWS.
server-image:
	docker build --provenance=false --platform $(SERVER_PLATFORM) -f talos-server/Dockerfile -t talos-server .

# The security checks GitHub and the AWS publish run (dev/security/check.sh),
# on the repo and a freshly built server image.
security: node_modules server-image
	sh dev/security/check.sh talos-server

install:
	bun install

typecheck: node_modules
	bun run typecheck

# CI=true makes a stray test.only fail here as it does in CI, instead of
# quietly skipping the tests beside it.
test: node_modules
	CI=true bun run test

# Checks the tables against a throwaway AWS emulator on its own port (the real
# dev setup is left alone): each table's key, save then find, and sign-out's
# update; the board routes (owners, refusals, two writers, claims); and a task
# taken through a small workflow by `talos tasks <task> step` with a fake
# worker (dev/boards-e2e). Needs Docker, so it isn't part of test.
test-db: node_modules
	@trap 'docker compose -p talos-test-db down -v >/dev/null 2>&1' EXIT; \
	docker compose -p talos-test-db -f docker-compose.yml -f dev/test-db/compose.override.yml up --build --detach --wait aws-emulator >/dev/null && \
	export AWS_ENDPOINT_URL=https://localhost:9597 AWS_REGION=us-east-1 NODE_TLS_REJECT_UNAUTHORIZED=0 && \
	(cd talos-server && bun test ./src/tests/tables/tables.emulator-check.ts ./src/tests/boards/board-routes.emulator-check.ts) && \
	bun test ./dev/boards-e2e/boards.e2e-check.ts

node_modules: package.json talos/package.json talos-server/package.json talos-shared/package.json talos-web/package.json talos-desktop/package.json
	bun install
	@touch node_modules

.env:
	@echo "No .env yet: copy .env.example to .env and fill it in." && exit 1
