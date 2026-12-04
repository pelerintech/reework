# Changelog

## [2.0.0](https://github.com/pelerintech/reework/compare/tui-v1.1.3...tui-v2.0.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* core, client, tui and types now require Node >= 24.

### Features

* require Node 24 ([c93f2de](https://github.com/pelerintech/reework/commit/c93f2de2663637ca7a8c4d5f65219497dbfa0e3b))


### Bug Fixes

* **core:** take the patched @hono/node-server and ws releases ([dfd3cdd](https://github.com/pelerintech/reework/commit/dfd3cdd3af2c991e70e160c3a83b4170c7a53af2))
* **core:** take the patched @hono/node-server and ws releases ([102d5e9](https://github.com/pelerintech/reework/commit/102d5e9086f81172625cf28c8d70400bf1f18b10))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @reework/client bumped to 2.0.0
    * @reework/types bumped to 2.0.0

## [1.1.3](https://github.com/pelerintech/reework/compare/tui-v1.1.2...tui-v1.1.3) (2026-11-29)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @reework/client bumped to 1.2.2
    * @reework/types bumped to 1.4.1

## [1.1.2](https://github.com/pelerintech/reework/compare/tui-v1.1.1...tui-v1.1.2) (2026-11-24)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @reework/client bumped to 1.2.1
    * @reework/types bumped to 1.4.0

## [1.1.1](https://github.com/pelerintech/reework/compare/tui-v1.1.0...tui-v1.1.1) (2026-11-17)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @reework/client bumped to 1.2.0
    * @reework/types bumped to 1.3.0

## [1.1.0](https://github.com/pelerintech/reework/compare/tui-v1.0.1...tui-v1.1.0) (2026-11-11)


### Features

* **core:** gate audience (v15) ([e12ee35](https://github.com/pelerintech/reework/commit/e12ee35602c7ec428da9ea9a94bce9f978e8edc1))
* **core:** plugin events (v16) ([cd007ba](https://github.com/pelerintech/reework/commit/cd007ba4612d86e7b3cb6dbbd52365681f100d82))
* **tui:** show a proposal card's audience ([12ecd06](https://github.com/pelerintech/reework/commit/12ecd069f2a08077101509d440baaff166479a23))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @reework/client bumped to 1.1.0
    * @reework/types bumped to 1.2.0

## [1.0.1](https://github.com/pelerintech/reework/compare/tui-v1.0.0...tui-v1.0.1) (2026-11-04)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @reework/client bumped to 1.0.1
    * @reework/types bumped to 1.1.0

## [1.0.0](https://github.com/pelerintech/reework/compare/tui-v0.1.0...tui-v1.0.0) (2026-11-03)


### ⚠ BREAKING CHANGES

* **core:** tools now get execute(args, ctx: ToolContext) and return a string or { output, isError, details } instead of pi-durable's execute(args, api, context) with output arrays. Plugin tasks and the raw StorageSeam are no longer part of the public contract, and Engine, CONTEXT, StorageSeam and toExtension moved to @reework/core/internal.

### Features

* **core:** make the framework runnable, publishable and ready for real agents ([bcefafc](https://github.com/pelerintech/reework/commit/bcefafc78d34d9036fadb34f2d8a43ded6e635d4))
* **core:** own the plugin contract and add cases, files, hooks and named models ([496cb7b](https://github.com/pelerintech/reework/commit/496cb7b5a590f149e1aef058c36e44732993a948))
* **core:** ship runnable framework core ([7e8223f](https://github.com/pelerintech/reework/commit/7e8223ffc899af6278f1b4ad44857fb6c76f0b90))
* harden the framework and rebuild the TUI on a conversation view ([a6c5035](https://github.com/pelerintech/reework/commit/a6c5035ee2f3a848becd3381e64c999e286031fd))
* **tui:** send input and decisions as a human ([02fabd7](https://github.com/pelerintech/reework/commit/02fabd7ae324b273d803508e0fa218942d7b78e8))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @reework/client bumped to 1.0.0
    * @reework/types bumped to 1.0.0
