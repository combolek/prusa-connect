# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

AGENTS.md, loaded above, is the project guide, and the rules in `.agents/rules/` are binding. This file adds only what Claude Code needs on top of it.

## Building

`./build.sh` runs `make build-full`. That builds `bin/server` with every optional feature and the embedded web app, so it is the one build command to use. Never pass `--deploy` unless asked. It stops the service on a remote host, copies the binary there and starts the service again.

`make build-ci` builds the same binary without the web app. It is faster when only Go code changed.

## Local deployment

The server built here runs on the LAN host `vapor` as the `prusa-connect` user service. `./build.sh --deploy` replaces that binary and restarts the service. Nothing goes to the public Prusa Connect.

- `https://vapor:6443/`: web UI and API.
- `https://vapor:6444/`: printer connection endpoint.
- One printer is registered: a CORE One+ with hostname `prusa`, running firmware built from `/scratch/bolek/src/Prusa-Firmware-Buddy`. That repo's `upload.sh` uses this server's API to upload a firmware `.bbf` and send `core.command.flash` to the printer.

Restarting the service drops the printer's connection, so deploy only when asked. A command sent through the API, such as flash, print or move, acts on the real printer, so it needs explicit approval too.

## Running one test

`make test-unit` runs the whole unit suite. To run one package or one test, call `go test` and give it the tag the package needs. Without the tag, the tagged test files are skipped and the run still prints `ok`:

```sh
go test -short -count=1 ./internal/printer/ -run 'TestName'
AUTHZ_REQUIRED_ENGINES=sqlite go test -short -count=1 ./internal/authz/... -run 'TestName'
go test -short -count=1 -tags diagnostics ./internal/app/ -run 'TestName'
go test -short -count=1 -tags observability ./internal/app/ -run 'TestName'
make test-race RACE_PACKAGES=./internal/app/
```

The tests behind the `postgres` tag need a real Postgres. `make test-engines` starts one. `sdk/` and each directory under `packages/` with a `go.mod` are separate modules, so run their tests from inside that directory.

For the web app, run `pnpm exec vitest run <file> -t '<name>'` in `frontend/`. The UX, craft and modules suites have their own configs (`pnpm run test:ux`, `test:craft`, `test:modules`). `pnpm run check` runs lint, format, svelte-check and the tests.

## Where code may go

The imports go one way, and `go test ./internal/arch/` refuses a change that breaks the direction. Run it after you move code between packages.

- `sdk/` holds the contracts. It imports only the standard library.
- `adapters/` implement the contracts. They import `sdk/` and never `internal/`.
- `internal/kernel/` holds primitives with no business meaning. A domain such as `authz` or `printer` imports only `kernel`, never another domain. Code two domains share goes into `kernel`. Code an adapter and an internal package share goes into `sdk/`.
- `internal/connector/`, `internal/transport/` and `internal/platform/` import `kernel` and one domain.
- `internal/app/` is the composition root. It builds and wires everything.

The full table is in [docs/map.md](docs/map.md).

Error codes, event types, resource kinds, the wire protocol, the OpenAPI document and other closed sets are generated. Each has a `make` `generate-...` target and a matching `make ...-check` gate that compares the output with the code. The names do not always match: `generate-wire-protocol` pairs with `wire-check`. After you change one of these sets, run its generator and commit the output.

## Commits

Never add a `Co-Authored-By:` line or any other model attribution, whatever the default is. Check 6 of `scripts/check-commit-style.sh` refuses it, and the line would hide the `Changelog:` trailer from the push gate. See [git-discipline](.agents/rules/git-discipline.md#attribution).
