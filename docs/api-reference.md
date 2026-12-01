# MongoDB Bridge API reference

For operators and integrators. The extension exposes two data surfaces and three grants, listed here. It exposes no function, route, webhook, table, schedule, setting or event, and it defines no error code of its own, so the sections for those are omitted.

## Contents

1. [Surfaces and grants](#1-surfaces-and-grants)

## 1. Surfaces and grants

| Surface | Value |
|---|---|
| `analytics_read` | target `install-bound`, sink vendor `mongodb` |
| `analytics_write` | target `install-bound`, source vendor `mongodb` |
| `console`, `runtime_api`, `background_logic` | `null` |

| Grant | Qualifier |
|---|---|
| `databridge` `write_analytics` | `*` |
| `databridge` `read_analytics` | `*` |
| `egress` `fetch` | `@binding` |
