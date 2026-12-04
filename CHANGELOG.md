# Changelog

All notable changes to this project will be documented in this file.

<!-- git-cliff-unreleased-start -->

<!-- git-cliff-unreleased-end -->

## [4.0.0](https://github.com/apify/apify-sdk-js/releases/tag/v4.0.0) (2026-12-03)

### 🚀 Features

- Export ApifyStorageClient (+ fix v4 e2e storage reads) (#633) ([be86ac9](https://github.com/apify/apify-sdk-js/commit/be86ac9c71926aee50815815fe550e8d0a7adb25)) by [@B4nan](https://github.com/B4nan)
- Resolve storage aliases natively in the Apify storage backend ([3f32509](https://github.com/apify/apify-sdk-js/commit/3f32509aa311f3cc4ee442c3a959f41c5e714361)) by [@B4nan](https://github.com/B4nan)
- Single and shared request queue access modes ([b2b4df6](https://github.com/apify/apify-sdk-js/commit/b2b4df61ee3619dd4957843e156fad6f1f5cfff5)) by [@B4nan](https://github.com/B4nan)
- Helper turning `globs`/`pseudoUrls` inputs into a `transformRequestFunction` (#689) ([fcb7c31](https://github.com/apify/apify-sdk-js/commit/fcb7c31f6e605d4cb8db3769c5e9ddb35add2258)) by [@barjin](https://github.com/barjin)
- Add default storage id configuration options (#731) ([2037b8b](https://github.com/apify/apify-sdk-js/commit/2037b8bf41035d61cae50af3216fbe90594befa5)) by [@janbuchar](https://github.com/janbuchar)
- [**breaking**] Make `Actor.getInput()` throw `ActorInputError` when there is no input (#746) ([cd433fd](https://github.com/apify/apify-sdk-js/commit/cd433fd5b2c96067f908cc04dd00f1d200a0ac6b)) by [@vladfrangu](https://github.com/vladfrangu)
- [**breaking**] Do not attempt to maintain single-node forefront-ordering in shared RQ mode ([#766](https://github.com/apify/apify-sdk-js/pull/766)) ([cd371b0](https://github.com/apify/apify-sdk-js/commit/cd371b06ae1e4bb47ce11eee8189eea4bdc7756e)) by [@janbuchar](https://github.com/janbuchar), closes [#747](https://github.com/apify/apify-sdk-js/issues/747)
- Add `Actor.startTask` to start task without waiting for it to finish ([#775](https://github.com/apify/apify-sdk-js/pull/775)) ([8ad518a](https://github.com/apify/apify-sdk-js/commit/8ad518a6c02aaa97563f6d6716057f687674e378)) by [@vdusek](https://github.com/vdusek), closes [#764](https://github.com/apify/apify-sdk-js/issues/764)
- Add `Actor.resurrect()` ([#769](https://github.com/apify/apify-sdk-js/pull/769)) ([2746985](https://github.com/apify/apify-sdk-js/commit/274698563c8c843296e8d74a355507c6a7c071cd)) by [@barjin](https://github.com/barjin), closes [#765](https://github.com/apify/apify-sdk-js/issues/765)
- Support named child runs that survive migration and resurrection ([#759](https://github.com/apify/apify-sdk-js/pull/759)) ([9235254](https://github.com/apify/apify-sdk-js/commit/923525446abb5ddf936cd926bf5663dd63442047)) by [@barjin](https://github.com/barjin), closes [#738](https://github.com/apify/apify-sdk-js/issues/738), [#740](https://github.com/apify/apify-sdk-js/issues/740)
- **charging:** Track deduplicated charges under an idempotency key ([#777](https://github.com/apify/apify-sdk-js/pull/777)) ([11a8e5c](https://github.com/apify/apify-sdk-js/commit/11a8e5c597a3fe663c76b48f628f6d8eece51ada)) by [@vladfrangu](https://github.com/vladfrangu), closes [#733](https://github.com/apify/apify-sdk-js/issues/733), [#786](https://github.com/apify/apify-sdk-js/issues/786)
- Accept a default value in Actor.getValue() ([#809](https://github.com/apify/apify-sdk-js/pull/809)) ([2304796](https://github.com/apify/apify-sdk-js/commit/2304796a5bbed968ae6375aec80883cbd2994e96)) by [@vladfrangu](https://github.com/vladfrangu), closes [#799](https://github.com/apify/apify-sdk-js/issues/799)
- Re-export apify-client error classes ([#808](https://github.com/apify/apify-sdk-js/pull/808)) ([c24387c](https://github.com/apify/apify-sdk-js/commit/c24387cd9390fec59b62e9578e2c471afcc91f82)) by [@vladfrangu](https://github.com/vladfrangu), closes [#798](https://github.com/apify/apify-sdk-js/issues/798)
- Abort named child runs when the parent is gracefully aborted ([#813](https://github.com/apify/apify-sdk-js/pull/813)) ([e114fe0](https://github.com/apify/apify-sdk-js/commit/e114fe08d42393b895de2bbc5059deaa8348a89f)) by [@barjin](https://github.com/barjin), closes [#739](https://github.com/apify/apify-sdk-js/issues/739)
- Fix Google Sheets sharing links in `requestsFromUrl` input ([#859](https://github.com/apify/apify-sdk-js/pull/859)) ([e58b713](https://github.com/apify/apify-sdk-js/commit/e58b7136fc014f1b5403fcddb4aa09d1a4397caa)) by [@barjin](https://github.com/barjin)
- Thread the requestId parameter through Actor.charge ([#831](https://github.com/apify/apify-sdk-js/pull/831)) ([2babbb3](https://github.com/apify/apify-sdk-js/commit/2babbb32252b3ad628c4cb8930f1a208d6d4d489)) by [@janbuchar](https://github.com/janbuchar), closes [#776](https://github.com/apify/apify-sdk-js/issues/776)
- [**breaking**] Always write the local charging log to `charging-log` ([#890](https://github.com/apify/apify-sdk-js/pull/890)) ([d971068](https://github.com/apify/apify-sdk-js/commit/d97106870010ff9f92cf94e74d99e17d5de809f5)) by [@vdusek](https://github.com/vdusek), closes [#792](https://github.com/apify/apify-sdk-js/issues/792), [#847](https://github.com/apify/apify-sdk-js/issues/847)
- Track every child run and drop runName ([#907](https://github.com/apify/apify-sdk-js/pull/907)) ([837997d](https://github.com/apify/apify-sdk-js/commit/837997d10f008b019420f4fdf1e19b9541e16524)) by [@barjin](https://github.com/barjin)

### 🐛 Bug Fixes

- **storage:** Fix storage alias resolution (#708) ([402bd64](https://github.com/apify/apify-sdk-js/commit/402bd6439af60ece818daad7bdc222b2460633ec)) by [@janbuchar](https://github.com/janbuchar)
- [**breaking**] Reconnect to platform events websocket after connection drop ([#778](https://github.com/apify/apify-sdk-js/pull/778)) ([5e3142b](https://github.com/apify/apify-sdk-js/commit/5e3142bbc20a9997b47aa99b5afd284ef337b22a)) by [@vladfrangu](https://github.com/vladfrangu), closes [#642](https://github.com/apify/apify-sdk-js/issues/642)
- [**breaking**] Pass main() options to exit() when the user function throws ([#804](https://github.com/apify/apify-sdk-js/pull/804)) ([1ecac89](https://github.com/apify/apify-sdk-js/commit/1ecac89f4738a330eb8b843d6beb2e4594ffbe69)) by [@vladfrangu](https://github.com/vladfrangu), closes [#782](https://github.com/apify/apify-sdk-js/issues/782)
- Honor exitCode in Actor.fail(\{ exitCode \}) ([#803](https://github.com/apify/apify-sdk-js/pull/803)) ([51c142b](https://github.com/apify/apify-sdk-js/commit/51c142b98c45f7ef7baa74c767aca59f721857e2)) by [@vladfrangu](https://github.com/vladfrangu), closes [#781](https://github.com/apify/apify-sdk-js/issues/781)
- [**breaking**] Return undefined from setStatusMessage() when no run was updated ([#807](https://github.com/apify/apify-sdk-js/pull/807)) ([b6fe672](https://github.com/apify/apify-sdk-js/commit/b6fe672b2bc17fe705e9d30b7ace5b78149dabbe)) by [@vladfrangu](https://github.com/vladfrangu), closes [#795](https://github.com/apify/apify-sdk-js/issues/795)
- Queue Actor.on() listeners registered before init() ([#805](https://github.com/apify/apify-sdk-js/pull/805)) ([7ce0b9d](https://github.com/apify/apify-sdk-js/commit/7ce0b9dd23f37dfa6c706d76963881c4cab2e7a0)) by [@vladfrangu](https://github.com/vladfrangu), closes [#790](https://github.com/apify/apify-sdk-js/issues/790)
- [**breaking**] Set abort() statusMessage on the correct aborted run([#806](https://github.com/apify/apify-sdk-js/pull/806)) ([e08633c](https://github.com/apify/apify-sdk-js/commit/e08633cb86177530255a9ff06f5e4333690746a9)) by [@vladfrangu](https://github.com/vladfrangu), closes [#794](https://github.com/apify/apify-sdk-js/issues/794)
- [**breaking**] Parse userIsPaying as a boolean ([#810](https://github.com/apify/apify-sdk-js/pull/810)) ([c4fddbf](https://github.com/apify/apify-sdk-js/commit/c4fddbf28094fc1790a2bd4bcd41237826b94e27)) by [@vladfrangu](https://github.com/vladfrangu), closes [#800](https://github.com/apify/apify-sdk-js/issues/800)
- [**breaking**] Remove `maxItems` from the run options in favor of `maxTotalChargeUsd` ([#814](https://github.com/apify/apify-sdk-js/pull/814)) ([ee507d3](https://github.com/apify/apify-sdk-js/commit/ee507d3242e8c32a707306fb5fa050a7d71a734b)) by [@barjin](https://github.com/barjin), closes [#768](https://github.com/apify/apify-sdk-js/issues/768)
- Use the Actor's configuration in useState() ([#823](https://github.com/apify/apify-sdk-js/pull/823)) ([32dac83](https://github.com/apify/apify-sdk-js/commit/32dac8388b2eae8c4c0aed2841135f7c988b4c97)) by [@vladfrangu](https://github.com/vladfrangu), closes [#793](https://github.com/apify/apify-sdk-js/issues/793)
- Fix re-opening a dropped storage via alias ([#840](https://github.com/apify/apify-sdk-js/pull/840)) ([d32ff09](https://github.com/apify/apify-sdk-js/commit/d32ff097df4d9f137b5eed7b3241ad406cfffea8)) by [@janbuchar](https://github.com/janbuchar), closes [#784](https://github.com/apify/apify-sdk-js/issues/784)
- Accept `checkAccess` in `ProxyConfiguration` constructor ([#850](https://github.com/apify/apify-sdk-js/pull/850)) ([f5767f2](https://github.com/apify/apify-sdk-js/commit/f5767f27052af58a5028c74b17059ba33a7c5ba1)) by [@barjin](https://github.com/barjin), closes [#789](https://github.com/apify/apify-sdk-js/issues/789)
- Ignore non-positive Actor.charge count like the Python SDK ([#854](https://github.com/apify/apify-sdk-js/pull/854)) ([e67d586](https://github.com/apify/apify-sdk-js/commit/e67d586bce913b2e9fb9191dd00a85d5a1315ad8)) by [@dheerajitbhu](https://github.com/dheerajitbhu), closes [#787](https://github.com/apify/apify-sdk-js/issues/787)
- Let Actor.reboot() be retried and time out on hanging listeners ([#827](https://github.com/apify/apify-sdk-js/pull/827)) ([98fe698](https://github.com/apify/apify-sdk-js/commit/98fe69832402fc0277ba15f83875fadeb8ae35d7)) by [@barjin](https://github.com/barjin), closes [#783](https://github.com/apify/apify-sdk-js/issues/783)
- Run without proxy locally when the proxy password is missing ([#824](https://github.com/apify/apify-sdk-js/pull/824)) ([b3d24bf](https://github.com/apify/apify-sdk-js/commit/b3d24bfab41605b62a50ae398403c6f93492e6c7)) by [@vladfrangu](https://github.com/vladfrangu), closes [#785](https://github.com/apify/apify-sdk-js/issues/785)
- Persist the charged event counts across container restarts ([#843](https://github.com/apify/apify-sdk-js/pull/843)) ([32d494a](https://github.com/apify/apify-sdk-js/commit/32d494a1ad22f34d2ee8b5b95ac75b8d6a6b9973)) by [@Pijukatel](https://github.com/Pijukatel), closes [#1209](https://github.com/apify/apify-sdk-js/issues/1209)
- Use prices from ACTOR_PRICING_INFO when running locally ([#900](https://github.com/apify/apify-sdk-js/pull/900)) ([07a50e8](https://github.com/apify/apify-sdk-js/commit/07a50e8f69ece344c5675ac2bcc62ed50e281f24)) by [@janbuchar](https://github.com/janbuchar), closes [#788](https://github.com/apify/apify-sdk-js/issues/788)
- Fix opening aliased storages ([#930](https://github.com/apify/apify-sdk-js/pull/930)) ([b9c35b9](https://github.com/apify/apify-sdk-js/commit/b9c35b990193e2e58c389b41a147a8a5a8632bf8)) by [@janbuchar](https://github.com/janbuchar), closes [#865](https://github.com/apify/apify-sdk-js/issues/865)

### 🚜 Refactor

- [**breaking**] Drop got-scraping, fs-extra, and ow dependencies (#636) ([fc9a473](https://github.com/apify/apify-sdk-js/commit/fc9a4733fbf34fd84446d7cd9ff96eb5695dbb39)) by [@B4nan](https://github.com/B4nan)
- [**breaking**] Rename config accessors to configuration ([f9926ec](https://github.com/apify/apify-sdk-js/commit/f9926ec68cde57eb47ecbcecb6a5af032a13482c)) by [@B4nan](https://github.com/B4nan)
- [**breaking**] Use native private class fields and remove underscore prefixes (#699) ([2f06205](https://github.com/apify/apify-sdk-js/commit/2f06205d0c325354e560d9d15121bb46cd425e4c)) by [@B4nan](https://github.com/B4nan)
- [**breaking**] Adapt to apify-client v3 (#704) ([dfeec23](https://github.com/apify/apify-sdk-js/commit/dfeec232a6c1846492f04676a8cc16907c352e03)) by [@vdusek](https://github.com/vdusek)
- [**breaking**] Remove the outdated SDK warning ([#822](https://github.com/apify/apify-sdk-js/pull/822)) ([36f7850](https://github.com/apify/apify-sdk-js/commit/36f78505db5203c68f386096f6e99489cbbf6963)) by [@vladfrangu](https://github.com/vladfrangu), closes [#819](https://github.com/apify/apify-sdk-js/issues/819)
- [**breaking**] Drop `APIFY_LOCAL_STORAGE_DIR` ([#864](https://github.com/apify/apify-sdk-js/pull/864)) ([7a2016f](https://github.com/apify/apify-sdk-js/commit/7a2016fde3c4a89065fce2097dce416d1436bcd6)) by [@barjin](https://github.com/barjin), closes [#801](https://github.com/apify/apify-sdk-js/issues/801)
- [**breaking**] Remove Actor.getEnv() ([#836](https://github.com/apify/apify-sdk-js/pull/836)) ([5d0f55a](https://github.com/apify/apify-sdk-js/commit/5d0f55add72b395bd7cc4e92dd1f1943b74ef2ec)) by [@vladfrangu](https://github.com/vladfrangu), closes [#818](https://github.com/apify/apify-sdk-js/issues/818)
- [**breaking**] Drop deprecated `cpuInfo` and unknown platform events ([#891](https://github.com/apify/apify-sdk-js/pull/891)) ([f4a0f7a](https://github.com/apify/apify-sdk-js/commit/f4a0f7af21c8f23c7290e017ae5e9afae9d455b8)) by [@vdusek](https://github.com/vdusek), closes [#848](https://github.com/apify/apify-sdk-js/issues/848)

### Build

- [**breaking**] Set up the v4 release line (Node >= 22, v4 CI, premajor betas) ([c876111](https://github.com/apify/apify-sdk-js/commit/c876111a760cb2c767561199cc8bd0e38dac4d98)) by [@B4nan](https://github.com/B4nan)

### Refactor

- [**breaking**] Convert to native ESM ([35b7506](https://github.com/apify/apify-sdk-js/commit/35b7506fa8c6731b3ec6ded810081cc2282a38fd)) by [@B4nan](https://github.com/B4nan)
- [**breaking**] Adapt SDK Configuration for crawlee v4 Configuration redesign ([8aa6577](https://github.com/apify/apify-sdk-js/commit/8aa6577116e4b3341c864d4c88b36fed719e165b)) by [@B4nan](https://github.com/B4nan)
- [**breaking**] Adapt PlatformEventManager to crawlee v4 EventManager API ([5a0be23](https://github.com/apify/apify-sdk-js/commit/5a0be237e9b7aba27365f597b8ac34a9d94fc77a)) by [@B4nan](https://github.com/B4nan)
- [**breaking**] Adapt storage layer and charging to crawlee v4 StorageClient ([987a5b0](https://github.com/apify/apify-sdk-js/commit/987a5b02cc1bfa64cfb80d4ed0f4a78888070152)) by [@B4nan](https://github.com/B4nan)
- [**breaking**] Adapt ProxyConfiguration to crawlee v4 ([f6de1b2](https://github.com/apify/apify-sdk-js/commit/f6de1b2e2d1820e736040f204be18eb3682ffd17)) by [@B4nan](https://github.com/B4nan)

## [3.7.2](https://github.com/apify/apify-sdk-js/releases/tag/v3.7.2) (2026-05-11)

### 🐛 Bug Fixes

- Drop only-allow preinstall, enforce pnpm via devEngines ([#606](https://github.com/apify/apify-sdk-js/pull/606)) ([2c1a2a8](https://github.com/apify/apify-sdk-js/commit/2c1a2a866272bd34d7557d7ebb91af840bc44a87)) by [@B4nan](https://github.com/B4nan)


## [3.7.1](https://github.com/apify/apify-sdk-js/releases/tag/v3.7.1) (2026-05-04)

### 🚀 Features

- Add subdivisionCode to proxy configuration ([#592](https://github.com/apify/apify-sdk-js/pull/592)) ([3dcc38a](https://github.com/apify/apify-sdk-js/commit/3dcc38a0fa008334da749b456b0a6da67a8e9e3b)) by [@daniil-poletaev](https://github.com/daniil-poletaev)


## [3.7.0](https://github.com/apify/apify-sdk-js/releases/tag/v3.7.0) (2026-03-12)

### 🚀 Features

- Support for Apify &quot;multiple datasets&quot; feature ([#571](https://github.com/apify/apify-sdk-js/pull/571)) ([0809bd3](https://github.com/apify/apify-sdk-js/commit/0809bd30b905042804aaa5234b2ff25f77eaf5d1)) by [@janbuchar](https://github.com/janbuchar), closes [#552](https://github.com/apify/apify-sdk-js/issues/552)
- Add automatic graceful exit handlers for `abort` and `migrating` events ([#561](https://github.com/apify/apify-sdk-js/pull/561)) ([5f6a1fc](https://github.com/apify/apify-sdk-js/commit/5f6a1fcbdb81b7261bf990cf17e267a6de723c8d)) by [@B4nan](https://github.com/B4nan)

### 🐛 Bug Fixes

- Remove unnecessary warning about not using PPE ([#573](https://github.com/apify/apify-sdk-js/pull/573)) ([4fba830](https://github.com/apify/apify-sdk-js/commit/4fba830bb94a218cb112959ced05e982b3294015)) by [@janbuchar](https://github.com/janbuchar), closes [#569](https://github.com/apify/apify-sdk-js/issues/569)
- Correctly limit pushed dataset items in PPE-aware mode ([#570](https://github.com/apify/apify-sdk-js/pull/570)) ([47c58d9](https://github.com/apify/apify-sdk-js/commit/47c58d9bfc90100ccdf62015a470e3a868c2782d)) by [@janbuchar](https://github.com/janbuchar)
- Fix PPE Actors termination on budget exhaustion ([#574](https://github.com/apify/apify-sdk-js/pull/574)) ([1288353](https://github.com/apify/apify-sdk-js/commit/1288353b866e508716233b38991cef56fdce1f93)) by [@janbuchar](https://github.com/janbuchar), closes [#572](https://github.com/apify/apify-sdk-js/issues/572)

## [3.6.0](https://github.com/apify/apify-sdk-js/releases/tag/v3.6.0) (2026-02-19)

### 🚀 Features

- Support all available options in `Actor.addWebhook()` ([#555](https://github.com/apify/apify-sdk-js/pull/555)) ([847f6d2](https://github.com/apify/apify-sdk-js/commit/847f6d2afc959598d21e3702739c076ca4ae344b)) by [@Copilot](https://github.com/Copilot), closes [#275](https://github.com/apify/apify-sdk-js/issues/275)

### 🐛 Bug Fixes

- Keep track of synthetic apify-default-dataset-item events ([#528](https://github.com/apify/apify-sdk-js/pull/528)) ([d69f727](https://github.com/apify/apify-sdk-js/commit/d69f7274e6b4fa2e4e121593ff1938676fb5a8d6)) by [@janbuchar](https://github.com/janbuchar), closes [#523](https://github.com/apify/apify-sdk-js/issues/523)

# Change Log

All notable changes to this project will be documented in this file.
See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## [3.5.3](https://github.com/apify/apify-sdk-js/compare/apify@3.5.2...apify@3.5.3) (2026-01-05)

### Bug Fixes

- correctly make use of apiPublicBaseUrl from config ([#521](https://github.com/apify/apify-sdk-js/issues/521)) ([6bb337b](https://github.com/apify/apify-sdk-js/commit/6bb337bd4aa0dce0d4ebcfe9bf93e68188f4d067))
- Fix type used for `options` argument of `Actor.start` ([#524](https://github.com/apify/apify-sdk-js/issues/524)) ([84b1ce8](https://github.com/apify/apify-sdk-js/commit/84b1ce80c4422126256f88616bb8b774a1ede87f))
- gracefully handle charging for unknown events on Platform ([#527](https://github.com/apify/apify-sdk-js/issues/527)) ([a64ccae](https://github.com/apify/apify-sdk-js/commit/a64ccae35ab9aecf3b257bba13722f7833c67574))

### Features

- add `ACTOR_PERMISSION_LEVEL` to env var interface ([#516](https://github.com/apify/apify-sdk-js/issues/516)) ([ca3a4df](https://github.com/apify/apify-sdk-js/commit/ca3a4df990ed15f896b59d5018e5ded955d6f9b6))
- Add `inherit` timeout option for `Actor.call` and `Actor.start` ([#518](https://github.com/apify/apify-sdk-js/issues/518)) ([4bf3c0e](https://github.com/apify/apify-sdk-js/commit/4bf3c0e030e6bacd4a67db25266afafa06f0d4c7))

## [3.5.2](https://github.com/apify/apify-sdk-js/compare/apify@3.5.1...apify@3.5.2) (2025-11-12)

### Bug Fixes

- Fix Actor.charge behavior when the budget is overdrawn ([#504](https://github.com/apify/apify-sdk-js/issues/504)) ([7d17dfa](https://github.com/apify/apify-sdk-js/commit/7d17dfad5a905e3add8b95af75fa2834bbd0b182))

### Performance Improvements

- don't await final status message ([#497](https://github.com/apify/apify-sdk-js/issues/497)) ([f726167](https://github.com/apify/apify-sdk-js/commit/f726167283d620ffab6ee7e95f639e0e1c6398af)), closes [/github.com/apify/crawlee/pull/3207#issuecomment-3435494322](https://github.com//github.com/apify/crawlee/pull/3207/issues/issuecomment-3435494322)

## [3.5.1](https://github.com/apify/apify-sdk-js/compare/apify@3.5.0...apify@3.5.1) (2025-10-20)

### Performance Improvements

- Use Apify-provided environment variables to obtain PPE pricing information ([#483](https://github.com/apify/apify-sdk-js/issues/483)) ([98dd09b](https://github.com/apify/apify-sdk-js/commit/98dd09b7d28f073e5cf35143634068b28d767d24)), closes [#481](https://github.com/apify/apify-sdk-js/issues/481)

# [3.5.0](https://github.com/apify/apify-sdk-js/compare/apify@3.4.5...apify@3.5.0) (2025-10-06)

### Bug Fixes

- adjust `ProxyConfiguration` to support crawlee v3.15 ([#473](https://github.com/apify/apify-sdk-js/issues/473)) ([f5c7feb](https://github.com/apify/apify-sdk-js/commit/f5c7febb8566e48d850cf27e4d2e2b048177394b))
- ensure the `Actor` instance is initialized while calling its methods ([#471](https://github.com/apify/apify-sdk-js/issues/471)) ([70465f7](https://github.com/apify/apify-sdk-js/commit/70465f7a5ab722b41c82e71a0a1addb0c8612ad0))

### Features

- allow skipping access checks when initializing ProxyConfiguration ([#474](https://github.com/apify/apify-sdk-js/issues/474)) ([c87a228](https://github.com/apify/apify-sdk-js/commit/c87a2289598c094e6700374f176fb91e4246aead)), closes [#472](https://github.com/apify/apify-sdk-js/issues/472)
- respect input schema defaults in `Actor.getInput()` ([#409](https://github.com/apify/apify-sdk-js/issues/409)) ([bd9181d](https://github.com/apify/apify-sdk-js/commit/bd9181d11044e66b56120c37a6813fe11a37556e)), closes [#287](https://github.com/apify/apify-sdk-js/issues/287)

## [3.4.5](https://github.com/apify/apify-sdk-js/compare/apify@3.4.4...apify@3.4.5) (2025-09-11)

### Bug Fixes

- consistent parameters for platform event listeners ([#451](https://github.com/apify/apify-sdk-js/issues/451)) ([705ae50](https://github.com/apify/apify-sdk-js/commit/705ae502495a6c2716552f16b8e1dc16e847ebcf)), closes [#405](https://github.com/apify/apify-sdk-js/issues/405)
- force quit stuck `Actor.exit()` calls ([#420](https://github.com/apify/apify-sdk-js/issues/420)) ([483fc43](https://github.com/apify/apify-sdk-js/commit/483fc4399890f3b2c00869c85c295b8c5aee8826))
- respect `forceCloud` in `KeyValueStore.getPublicUrl()` calls ([#462](https://github.com/apify/apify-sdk-js/issues/462)) ([12e5f9f](https://github.com/apify/apify-sdk-js/commit/12e5f9f877465e04829e390ed1dff2a0b34e66e8)), closes [#302](https://github.com/apify/apify-sdk-js/issues/302) [#459](https://github.com/apify/apify-sdk-js/issues/459)

## [3.4.4](https://github.com/apify/apify-sdk-js/compare/apify@3.4.3...apify@3.4.4) (2025-07-28)

**Note:** Version bump only for package apify

## [3.4.3](https://github.com/apify/apify-sdk-js/compare/apify@3.4.2...apify@3.4.3) (2025-07-14)

### Bug Fixes

- Return eventChargeLimitReached=false for charge calls with count=0 ([#395](https://github.com/apify/apify-sdk-js/issues/395)) ([4f97da0](https://github.com/apify/apify-sdk-js/commit/4f97da0cf4bbda33dcaa3d91f0f543f080dbab8b)), closes [#372](https://github.com/apify/apify-sdk-js/issues/372)

## [3.4.2](https://github.com/apify/apify-sdk-js/compare/apify@3.4.1...apify@3.4.2) (2025-05-19)

### Bug Fixes

- improve extension of `Configuration` class to fix issues in native ESM projects ([#394](https://github.com/apify/apify-sdk-js/issues/394)) ([8842706](https://github.com/apify/apify-sdk-js/commit/884270611e09a0fec40903958f74d458ba454300))

## [3.4.1](https://github.com/apify/apify-sdk-js/compare/apify@3.4.0...apify@3.4.1) (2025-05-07)

### Bug Fixes

- convert `[@apilink](https://github.com/apilink)` to `[@link](https://github.com/link)` on build ([#383](https://github.com/apify/apify-sdk-js/issues/383)) ([ccae1ac](https://github.com/apify/apify-sdk-js/commit/ccae1ac9737dfc5bfc64e4586846e413ddb54a37))
- improve check for crawlee version mismatch ([#386](https://github.com/apify/apify-sdk-js/issues/386)) ([721e67d](https://github.com/apify/apify-sdk-js/commit/721e67dbde367b01e1347900b73394221bca0c9d)), closes [#375](https://github.com/apify/apify-sdk-js/issues/375)
- prefer proxy password from env var ([#385](https://github.com/apify/apify-sdk-js/issues/385)) ([132b5dc](https://github.com/apify/apify-sdk-js/commit/132b5dc5b0c5b77cad357b4d022b53ab6801a3a2)), closes [#20502](https://github.com/apify/apify-sdk-js/issues/20502)

# [3.4.0](https://github.com/apify/apify-sdk-js/compare/apify@3.3.2...apify@3.4.0) (2025-04-01)

### Features

- sign record's public url ([#358](https://github.com/apify/apify-sdk-js/issues/358)) ([6274cc0](https://github.com/apify/apify-sdk-js/commit/6274cc018ab3b02787c234eacbb025d4d973a95d))

## [3.3.2](https://github.com/apify/apify-sdk-js/compare/apify@3.3.1...apify@3.3.2) (2025-02-20)

### Bug Fixes

- ensure `maxTotalChargeUsd` is correctly mapped to number, consider empty string as infinity ([#361](https://github.com/apify/apify-sdk-js/issues/361)) ([bb65f70](https://github.com/apify/apify-sdk-js/commit/bb65f70be4750c8dc1bee368f849fafa924add39))

## [3.3.1](https://github.com/apify/apify-sdk-js/compare/apify@3.3.0...apify@3.3.1) (2025-02-19)

### Bug Fixes

- Add workaround for incorrect handling of maxTotalChargeUsd ([#360](https://github.com/apify/apify-sdk-js/issues/360)) ([acb2abe](https://github.com/apify/apify-sdk-js/commit/acb2abe9a3422e5b0b28972085377664173fd3ff))

# [3.3.0](https://github.com/apify/apify-sdk-js/compare/apify@3.2.6...apify@3.3.0) (2025-02-06)

### Bug Fixes

- load `initialCount` in `openRequestQueue()` ([#339](https://github.com/apify/apify-sdk-js/issues/339)) ([48548cd](https://github.com/apify/apify-sdk-js/commit/48548cd088365b84a0178ba38c5d3da7f4922ade))
- prevent reboot loops ([#345](https://github.com/apify/apify-sdk-js/issues/345)) ([271bc99](https://github.com/apify/apify-sdk-js/commit/271bc999c1a6c75f8e8359214237b51f8ade03c7))

### Features

- Actor.charge() ([#346](https://github.com/apify/apify-sdk-js/issues/346)) ([e26e496](https://github.com/apify/apify-sdk-js/commit/e26e49669cae04df11f2138b80549e5cd8611b3c))
- add SDK and Crawlee version to the `ApifyClient`'s user agent ([#335](https://github.com/apify/apify-sdk-js/issues/335)) ([9c069a1](https://github.com/apify/apify-sdk-js/commit/9c069a1643f0a5f417765e9391550ae06c50160f)), closes [#331](https://github.com/apify/apify-sdk-js/issues/331)
- add standby URL, change default port ([#328](https://github.com/apify/apify-sdk-js/issues/328)) ([7d265f3](https://github.com/apify/apify-sdk-js/commit/7d265f3e2a7dfdda232e0bbf7c6bb73736112950))

## [3.2.6](https://github.com/apify/apify-sdk-js/compare/apify@3.2.5...apify@3.2.6) (2024-10-07)

### Bug Fixes

- decode special characters in proxy `username` and `password` ([#326](https://github.com/apify/apify-sdk-js/issues/326)) ([9a7a4d0](https://github.com/apify/apify-sdk-js/commit/9a7a4d0ecc30f21d2be607840ce28903dbf1d191))

## [3.2.5](https://github.com/apify/apify-sdk-js/compare/apify@3.2.4...apify@3.2.5) (2024-08-14)

### Features

- add `metaOrigin` to `Actor.config` ([#320](https://github.com/apify/apify-sdk-js/issues/320)) ([5a4d2eb](https://github.com/apify/apify-sdk-js/commit/5a4d2ebb9218bd342438f740d035a563444037d3))

## [3.2.4](https://github.com/apify/apify-sdk-js/compare/apify@3.2.3...apify@3.2.4) (2024-07-04)

### Bug Fixes

- add `standbyPort` to `ConfigurationOptions` ([#311](https://github.com/apify/apify-sdk-js/issues/311)) ([530b8a1](https://github.com/apify/apify-sdk-js/commit/530b8a133f2808c61e079449156e5ed1fe73ce64))

### Features

- add standby port to configuration ([#310](https://github.com/apify/apify-sdk-js/issues/310)) ([cc26098](https://github.com/apify/apify-sdk-js/commit/cc26098da862a7338fdf776956b904d5672a5daf))

## [3.2.3](https://github.com/apify/apify-sdk-js/compare/apify@3.2.2...apify@3.2.3) (2024-06-03)

### Bug Fixes

- respect `KVS.getPublicUrl()` from core when not on apify platform ([#302](https://github.com/apify/apify-sdk-js/issues/302)) ([a4d80bb](https://github.com/apify/apify-sdk-js/commit/a4d80bbeee2fd2db145638b17757fa5f673e7452))

## [3.2.2](https://github.com/apify/apify-sdk-js/compare/apify@3.2.1...apify@3.2.2) (2024-05-23)

### Bug Fixes

- dont fail on resolution of not installed packages ([0cea251](https://github.com/apify/apify-sdk-js/commit/0cea251b35c652d529320a0570d6b283f52f0ac1))

## [3.2.1](https://github.com/apify/apify-sdk-js/compare/apify@3.2.0...apify@3.2.1) (2024-05-23)

### Features

- validate crawlee versions in `Actor.init` ([#301](https://github.com/apify/apify-sdk-js/issues/301)) ([66ff6a9](https://github.com/apify/apify-sdk-js/commit/66ff6a9090e9e3321a217e14019e8c3001e3df4d)), closes [#237](https://github.com/apify/apify-sdk-js/issues/237)

# [3.2.0](https://github.com/apify/apify-sdk-js/compare/apify@3.1.16...apify@3.2.0) (2024-04-11)

### Features

- support for proxy tiers ([#290](https://github.com/apify/apify-sdk-js/issues/290)) ([fff3a66](https://github.com/apify/apify-sdk-js/commit/fff3a66d3a0fe5080121cc083e27f59db3d979b5))

## [3.1.16](https://github.com/apify/apify-sdk-js/compare/apify@3.1.15...apify@3.1.16) (2024-02-23)

**Note:** Version bump only for package apify

## [3.1.15](https://github.com/apify/apify-sdk-js/compare/apify@3.1.14...apify@3.1.15) (2024-01-08)

### Features

- ignore proxy configuration locally if no valid token or password is found ([#272](https://github.com/apify/apify-sdk-js/issues/272)) ([0931c2e](https://github.com/apify/apify-sdk-js/commit/0931c2e27e48425bfc58c5df80cd42ed66b9395d)), closes [#262](https://github.com/apify/apify-sdk-js/issues/262)

## [3.1.14](https://github.com/apify/apify-sdk-js/compare/apify@3.1.13...apify@3.1.14) (2023-11-27)

**Note:** Version bump only for package apify

## [3.1.13](https://github.com/apify/apify-sdk-js/compare/apify@3.1.12...apify@3.1.13) (2023-11-15)

### Bug Fixes

- **apify:** declare got-scraping as dependency ([#252](https://github.com/apify/apify-sdk-js/issues/252)) ([a6bcf1d](https://github.com/apify/apify-sdk-js/commit/a6bcf1d578a7c7ebbb23b3768e8bbf9e94e2b404))

## [3.1.12](https://github.com/apify/apify-sdk-js/compare/apify@3.1.11...apify@3.1.12) (2023-10-05)

### Bug Fixes

- add more logging to `Actor.init` and `Actor.exit` ([#236](https://github.com/apify/apify-sdk-js/issues/236)) ([b7e01fc](https://github.com/apify/apify-sdk-js/commit/b7e01fc649de84d6f1391bf95e0f349f7ca32536))

## [3.1.11](https://github.com/apify/apify-sdk-js/compare/apify@3.1.10...apify@3.1.11) (2023-10-04)

### Bug Fixes

- run the whole `Actor.exit()` code inside a timeout handler ([#235](https://github.com/apify/apify-sdk-js/issues/235)) ([c8aabae](https://github.com/apify/apify-sdk-js/commit/c8aabaee5f2de1ab40947f47f95f54ccff37cad0))

### Features

- Use `.reboot()` instead of `.metamorph()` for reboot ([#227](https://github.com/apify/apify-sdk-js/issues/227)) ([8c0bff5](https://github.com/apify/apify-sdk-js/commit/8c0bff5a8d3ea65e532b3700b34b9c563856158a))

## [3.1.10](https://github.com/apify/apify-sdk-js/compare/apify@3.1.9...apify@3.1.10) (2023-09-07)

### Bug Fixes

- require newer version of crawlee to fix possible issues with `purgeDefaultStorages` ([#226](https://github.com/apify/apify-sdk-js/issues/226)) ([95cf31f](https://github.com/apify/apify-sdk-js/commit/95cf31f3d1d054a1c8e3daac89f41bbb0aaddbba))

## [3.1.9](https://github.com/apify/apify-sdk-js/compare/apify@3.1.8...apify@3.1.9) (2023-09-06)

**Note:** Version bump only for package apify

## [3.1.8](https://github.com/apify/apify-sdk-js/compare/apify@3.1.7...apify@3.1.8) (2023-07-20)

### Bug Fixes

- require newer version of apify-client and other packages ([24a3a4b](https://github.com/apify/apify-sdk-js/commit/24a3a4b5bf2f61e690348727e7f24c06c45a0999))

### Features

- Use Actor env vars ([#216](https://github.com/apify/apify-sdk-js/issues/216)) ([11ff740](https://github.com/apify/apify-sdk-js/commit/11ff740ad3d2bdd37fce011d94b64ea01413b0d9))

## [3.1.7](https://github.com/apify/apify-sdk-js/compare/apify@3.1.6...apify@3.1.7) (2023-06-09)

**Note:** Version bump only for package apify

## [3.1.6](https://github.com/apify/apify-sdk-js/compare/apify@3.1.5...apify@3.1.6) (2023-06-09)

### Bug Fixes

- only print status message when explicitly provided in `Actor.exit()` ([#203](https://github.com/apify/apify-sdk-js/issues/203)) ([85159e4](https://github.com/apify/apify-sdk-js/commit/85159e499984c78eee90b6d92332ea63b9f46c8c))

## [3.1.5](https://github.com/apify/apify-sdk-js/compare/apify@3.1.4...apify@3.1.5) (2023-05-31)

### Bug Fixes

- add missing `options` parameter to `Actor.setStatusMessage()` ([712e8c6](https://github.com/apify/apify-sdk-js/commit/712e8c66755ac8baeb35fcc1ad000487da8b2c48))

### Features

- add `Actor.getInputOrThrow()` method ([#198](https://github.com/apify/apify-sdk-js/issues/198)) ([5fbbfe4](https://github.com/apify/apify-sdk-js/commit/5fbbfe4960a79fbbd23f4fdd7d07a1a5063820f4))

## [3.1.4](https://github.com/apify/apify-sdk-js/compare/apify@3.1.3...apify@3.1.4) (2023-03-23)

### Bug Fixes

- log status message only once and without prefix ([#179](https://github.com/apify/apify-sdk-js/issues/179)) ([1f11a6a](https://github.com/apify/apify-sdk-js/commit/1f11a6ad8ebc8a0cfaef58be47ba8b12c75018f1))

## [3.1.3](https://github.com/apify/apify-sdk-js/compare/apify@3.1.2...apify@3.1.3) (2023-03-22)

### Bug Fixes

- `call/callTask` accept `waitSecs` instead of `waitForFinish` ([#176](https://github.com/apify/apify-sdk-js/issues/176)) ([f0c73d8](https://github.com/apify/apify-sdk-js/commit/f0c73d8765091212f2abb4b4faaf109f9447d90a))

### Features

- terminal message on Actor.exit() ([#172](https://github.com/apify/apify-sdk-js/issues/172)) ([e0feca8](https://github.com/apify/apify-sdk-js/commit/e0feca895766af0d92fbf78ca4c2d7b49bd2acff))

## [3.1.2](https://github.com/apify/apify-sdk-js/compare/apify@3.1.1...apify@3.1.2) (2023-02-07)

### Bug Fixes

- declare missing dependency on tslib ([bc27118](https://github.com/apify/apify-sdk-js/commit/bc27118daab211857305f7617b1ee1433da13d4a))
- remove unused export of `QueueOperationInfoOptions` ([b29fe48](https://github.com/apify/apify-sdk-js/commit/b29fe4853d637ab527a7f7e3e53c7a5b0fe27a32))

## [3.1.1](https://github.com/apify/apify-sdk-js/compare/apify@3.1.0...apify@3.1.1) (2022-11-13)

### Features

- add `statusMessage` to `AbortOptions` ([fb10bb6](https://github.com/apify/apify-sdk-js/commit/fb10bb60c12c0af97e41ae88adcf0b2000286235))
- warn about Actor not being initialized before using storage methods ([#126](https://github.com/apify/apify-sdk-js/issues/126)) ([91cd246](https://github.com/apify/apify-sdk-js/commit/91cd2467d111de19490a6bf47b4a9138f26a37d4))

# 3.1.0 (2022-10-13)

### Bug Fixes

- **apify:** add `@apify/timeout` to dependencies ([#76](https://github.com/apify/apify-sdk-js/issues/76)) ([1d64a1f](https://github.com/apify/apify-sdk-js/commit/1d64a1fa8f0e88a96eb82c2669e85b09dd4f372d))
- use correct event manager for Actor methods ([#49](https://github.com/apify/apify-sdk-js/issues/49)) ([ef3a0c5](https://github.com/apify/apify-sdk-js/commit/ef3a0c54359be64c89e76b0cac600cd780281321))
- wait for memory storage to write changes before `Actor.exit` exists the process ([c721d98](https://github.com/apify/apify-sdk-js/commit/c721d988141cf5b7aa170fddeffb792ded769622))

### Features

- add `Actor.useState()` helper ([#98](https://github.com/apify/apify-sdk-js/issues/98)) ([27dc413](https://github.com/apify/apify-sdk-js/commit/27dc4139caa0a2d94c570edac2cb628f6b3f747c))
- **apify:** add decryption for input secrets ([#83](https://github.com/apify/apify-sdk-js/issues/83)) ([78bb990](https://github.com/apify/apify-sdk-js/commit/78bb990817c01254de19c828937181c1263e21eb))
- re-export the logger in Actor sdk ([#54](https://github.com/apify/apify-sdk-js/issues/54)) ([c78d8a4](https://github.com/apify/apify-sdk-js/commit/c78d8a44d7af5de7fda7bf2e436fefda752a4b1a))
- update @apify/scraper-tools ([#37](https://github.com/apify/apify-sdk-js/issues/37)) ([788913e](https://github.com/apify/apify-sdk-js/commit/788913e0cc669b15b35359df30202a449b881b5f))
- update the scrapers ([#70](https://github.com/apify/apify-sdk-js/issues/70)) ([efbfc44](https://github.com/apify/apify-sdk-js/commit/efbfc442bc8be4f07b5f2432a750cb861d7f05e8))

## [3.0.0](https://github.com/apify/apify-sdk-js/compare/v2.3.2...v3.0.0) (2022-07-13)

This section summarizes most of the breaking changes between Crawlee (v3) and Apify SDK (v2). Crawlee is the spiritual successor to Apify SDK, so we decided to keep the versioning and release Crawlee as v3.

### Crawlee vs Apify SDK

Up until version 3 of `apify`, the package contained both scraping related tools and Apify platform related helper methods. With v3 we are splitting the whole project into two main parts:

- Crawlee, the new web-scraping library, available as `crawlee` package on NPM
- Apify SDK, helpers for the Apify platform, available as `apify` package on NPM

Moreover, the Crawlee library is published as several packages under `@crawlee` namespace:

- `@crawlee/core`: the base for all the crawler implementations, also contains things like `Request`, `RequestQueue`, `RequestList` or `Dataset` classes
- `@crawlee/basic`: exports `BasicCrawler`
- `@crawlee/cheerio`: exports `CheerioCrawler`
- `@crawlee/browser`: exports `BrowserCrawler` (which is used for creating `@crawlee/playwright` and `@crawlee/puppeteer`)
- `@crawlee/playwright`: exports `PlaywrightCrawler`
- `@crawlee/puppeteer`: exports `PuppeteerCrawler`
- `@crawlee/memory-storage`: `@apify/storage-local` alternative
- `@crawlee/browser-pool`: previously `browser-pool` package
- `@crawlee/utils`: utility methods
- `@crawlee/types`: holds TS interfaces mainly about the `StorageClient`

#### Installing Crawlee

> As Crawlee is not yet released as `latest`, we need to install from the `next` distribution tag!

Most of the Crawlee packages are extending and reexporting each other, so it's enough to install just the one you plan on using, e.g. `@crawlee/playwright` if you plan on using `playwright` - it already contains everything from the `@crawlee/browser` package, which includes everything from `@crawlee/basic`, which includes everything from `@crawlee/core`.

```bash
npm install crawlee@next
```

Or if all we need is cheerio support, we can install only @crawlee/cheerio

```bash
npm install @crawlee/cheerio@next
```

When using `playwright` or `puppeteer`, we still need to install those dependencies explicitly - this allows the users to be in control of which version will be used.

```bash
npm install crawlee@next playwright
# or npm install @crawlee/playwright@next playwright
```

Alternatively we can also use the `crawlee` meta-package which contains (re-exports) most of the `@crawlee/*` packages, and therefore contains all the crawler classes.

> Sometimes you might want to use some utility methods from `@crawlee/utils`, so you might want to install that as well. This package contains some utilities that were previously available under `Apify.utils`. Browser related utilities can be also found in the crawler packages (e.g. `@crawlee/playwright`).

### Full TypeScript support

Both Crawlee and Apify SDK are full TypeScript rewrite, so they include up-to-date types in the package. For your TypeScript crawlers we recommend using our predefined TypeScript configuration from `@apify/tsconfig` package. Don't forget to set the `module` and `target` to `ES2022` or above to be able to use top level await.

> The `@apify/tsconfig` config has [`noImplicitAny`](https://www.typescriptlang.org/tsconfig#noImplicitAny) enabled, you might want to disable it during the initial development as it will cause build failures if you left some unused local variables in your code.

```json title="tsconfig.json"
{
    "extends": "@apify/tsconfig",
    "compilerOptions": {
        "module": "ES2022",
        "target": "ES2022",
        "outDir": "dist",
        "lib": ["DOM"]
    },
    "include": ["./src/**/*"]
}
```

#### Docker build

For `Dockerfile` we recommend using multi-stage build, so you don't install the dev dependencies like TypeScript in your final image:

```dockerfile title="Dockerfile"
# using multistage build, as we need dev deps to build the TS source code
FROM apify/actor-node:16 AS builder

# copy all files, install all dependencies (including dev deps) and build the project
COPY . ./
RUN npm install --include=dev \
    && npm run build

# create final image
FROM apify/actor-node:16
# copy only necessary files
COPY --from=builder /usr/src/app/package*.json ./
COPY --from=builder /usr/src/app/README.md ./
COPY --from=builder /usr/src/app/dist ./dist
COPY --from=builder /usr/src/app/apify.json ./apify.json
COPY --from=builder /usr/src/app/INPUT_SCHEMA.json ./INPUT_SCHEMA.json

# install only prod deps
RUN npm --quiet set progress=false \
    && npm install --only=prod --no-optional \
    && echo "Installed NPM packages:" \
    && (npm list --only=prod --no-optional --all || true) \
    && echo "Node.js version:" \
    && node --version \
    && echo "NPM version:" \
    && npm --version

# run compiled code
CMD npm run start:prod
```

### Browser fingerprints

Previously we had a magical `stealth` option in the puppeteer crawler that enabled several tricks aiming to mimic the real users as much as possible. While this worked to a certain degree, we decided to replace it with generated browser fingerprints.

In case we don't want to have dynamic fingerprints, we can disable this behaviour via `useFingerprints` in `browserPoolOptions`:

```ts
const crawler = new PlaywrightCrawler({
    browserPoolOptions: {
        useFingerprints: false,
    },
});
```

### Session cookie method renames

Previously, if we wanted to get or add cookies for the session that would be used for the request, we had to call `session.getPuppeteerCookies()` or `session.setPuppeteerCookies()`. Since this method could be used for any of our crawlers, not just `PuppeteerCrawler`, the methods have been renamed to `session.getCookies()` and `session.setCookies()` respectively. Otherwise, their usage is exactly the same!

### Memory storage

When we store some data or intermediate state (like the one `RequestQueue` holds), we now use `@crawlee/memory-storage` by default. It is an alternative to the `@apify/storage-local`, that stores the state inside memory (as opposed to SQLite database used by `@apify/storage-local`). While the state is stored in memory, it also dumps it to the file system, so we can observe it, as well as respects the existing data stored in KeyValueStore (e.g. the `INPUT.json` file).

When we want to run the crawler on Apify platform, we need to use `Actor.init` or `Actor.main`, which will automatically switch the storage client to `ApifyClient` when on the Apify platform.

We can still use the `@apify/storage-local`, to do it, first install it pass it to the `Actor.init` or `Actor.main` options:

> `@apify/storage-local` v2.1.0+ is required for Crawlee

```ts
import { Actor } from 'apify';
import { ApifyStorageLocal } from '@apify/storage-local';

const storage =
    new ApifyStorageLocal(/* options like `enableWalMode` belong here */);
await Actor.init({ storage });
```

### Purging of the default storage

Previously the state was preserved between local runs, and we had to use `--purge` argument of the `apify-cli`. With Crawlee, this is now the default behaviour, we purge the storage automatically on `Actor.init/main` call. We can opt out of it via `purge: false` in the `Actor.init` options.

### Renamed crawler options and interfaces

Some options were renamed to better reflect what they do. We still support all the old parameter names too, but not at the TS level.

- `handleRequestFunction` -> `requestHandler`
- `handlePageFunction` -> `requestHandler`
- `handleRequestTimeoutSecs` -> `requestHandlerTimeoutSecs`
- `handlePageTimeoutSecs` -> `requestHandlerTimeoutSecs`
- `requestTimeoutSecs` -> `navigationTimeoutSecs`
- `handleFailedRequestFunction` -> `failedRequestHandler`

We also renamed the crawling context interfaces, so they follow the same convention and are more meaningful:

- `CheerioHandlePageInputs` -> `CheerioCrawlingContext`
- `PlaywrightHandlePageFunction` -> `PlaywrightCrawlingContext`
- `PuppeteerHandlePageFunction` -> `PuppeteerCrawlingContext`

### Context aware helpers

Some utilities previously available under `Apify.utils` namespace are now moved to the crawling context and are _context aware_. This means they have some parameters automatically filled in from the context, like the current `Request` instance or current `Page` object, or the `RequestQueue` bound to the crawler.

#### Enqueuing links

One common helper that received more attention is the `enqueueLinks`. As mentioned above, it is context aware - we no longer need pass in the `requestQueue` or `page` arguments (or the cheerio handle `$`). In addition to that, it now offers 3 enqueuing strategies:

- `EnqueueStrategy.All` (`'all'`): Matches any URLs found
- `EnqueueStrategy.SameHostname` (`'same-hostname'`) Matches any URLs that have the same subdomain as the base URL (default)
- `EnqueueStrategy.SameDomain` (`'same-domain'`) Matches any URLs that have the same domain name. For example, `https://wow.an.example.com` and `https://example.com` will both be matched for a base url of `https://example.com`.

This means we can even call `enqueueLinks()` without any parameters. By default, it will go through all the links found on current page and filter only those targeting the same subdomain.

Moreover, we can specify patterns the URL should match via globs:

```ts
const crawler = new PlaywrightCrawler({
    async requestHandler({ enqueueLinks }) {
        await enqueueLinks({
            globs: ['https://apify.com/*/*'],
            // we can also use `regexps` and `pseudoUrls` keys here
        });
    },
});
```

### Implicit `RequestQueue` instance

All crawlers now have the `RequestQueue` instance automatically available via `crawler.getRequestQueue()` method. It will create the instance for you if it does not exist yet. This mean we no longer need to create the `RequestQueue` instance manually, and we can just use `crawler.addRequests()` method described underneath.

> We can still create the `RequestQueue` explicitly, the `crawler.getRequestQueue()` method will respect that and return the instance provided via crawler options.

### `crawler.addRequests()`

We can now add multiple requests in batches. The newly added `addRequests` method will handle everything for us. It enqueues the first 1000 requests and resolves, while continuing with the rest in the background, again in a smaller 1000 items batches, so we don't fall into any API rate limits. This means the crawling will start almost immediately (within few seconds at most), something previously possible only with a combination of `RequestQueue` and `RequestList`.

```ts
// will resolve right after the initial batch of 1000 requests is added
const result = await crawler.addRequests([
    /* many requests, can be even millions */
]);

// if we want to wait for all the requests to be added, we can await the `waitForAllRequestsToBeAdded` promise
await result.waitForAllRequestsToBeAdded;
```

### Less verbose error logging

Previously an error thrown from inside request handler resulted in full error object being logged. With Crawlee, we log only the error message as a warning as long as we know the request will be retried. If you want to enable verbose logging like in v2, use the `CRAWLEE_VERBOSE_LOG` env var.

### Removal of `requestAsBrowser`

In v1 we replaced the underlying implementation of `requestAsBrowser` to be just a proxy over calling [`got-scraping`](https://github.com/apify/got-scraping) - our custom extension to `got` that tries to mimic the real browsers as much as possible. With v3, we are removing the `requestAsBrowser`, encouraging the use of [`got-scraping`](https://github.com/apify/got-scraping) directly.

For easier migration, we also added `context.sendRequest()` helper that allows processing the context bound `Request` object through [`got-scraping`](https://github.com/apify/got-scraping):

```ts
const crawler = new BasicCrawler({
    async requestHandler({ sendRequest, log }) {
        // we can use the options parameter to override gotScraping options
        const res = await sendRequest({ responseType: 'json' });
        log.info('received body', res.body);
    },
});
```

#### How to use `sendRequest()`?

See [the Got Scraping guide](https://crawlee.dev/js/docs/3.18/guides/got-scraping).

#### Removed options

The `useInsecureHttpParser` option has been removed. It's permanently set to `true` in order to better mimic browsers' behavior.

Got Scraping automatically performs protocol negotiation, hence we removed the `useHttp2` option. It's set to `true` - 100% of browsers nowadays are capable of HTTP/2 requests. Oh, more and more of the web is using it too!

#### Renamed options

In the `requestAsBrowser` approach, some of the options were named differently. Here's a list of renamed options:

##### `payload`

This options represents the body to send. It could be a `string` or a `Buffer`. However, there is no `payload` option anymore. You need to use `body` instead. Or, if you wish to send JSON, `json`. Here's an example:

```ts
// Before:
await Apify.utils.requestAsBrowser({ …, payload: 'Hello, world!' });
await Apify.utils.requestAsBrowser({ …, payload: Buffer.from('c0ffe', 'hex') });
await Apify.utils.requestAsBrowser({ …, json: { hello: 'world' } });

// After:
await gotScraping({ …, body: 'Hello, world!' });
await gotScraping({ …, body: Buffer.from('c0ffe', 'hex') });
await gotScraping({ …, json: { hello: 'world' } });
```

##### `ignoreSslErrors`

It has been renamed to `https.rejectUnauthorized`. By default, it's set to `false` for convenience. However, if you want to make sure the connection is secure, you can do the following:

```ts
// Before:
await Apify.utils.requestAsBrowser({ …, ignoreSslErrors: false });

// After:
await gotScraping({ …, https: { rejectUnauthorized: true } });
```

Please note: the meanings are opposite! So we needed to invert the values as well.

##### `header-generator` options

`useMobileVersion`, `languageCode` and `countryCode` no longer exist. Instead, you need to use `headerGeneratorOptions` directly:

```ts
// Before:
await Apify.utils.requestAsBrowser({
    …,
    useMobileVersion: true,
    languageCode: 'en',
    countryCode: 'US',
});

// After:
await gotScraping({
    …,
    headerGeneratorOptions: {
        devices: ['mobile'], // or ['desktop']
        locales: ['en-US'],
    },
});
```

##### `timeoutSecs`

In order to set a timeout, use `timeout.request` (which is **milliseconds** now).

```ts
// Before:
await Apify.utils.requestAsBrowser({
    …,
    timeoutSecs: 30,
});

// After:
await gotScraping({
    …,
    timeout: {
        request: 30 * 1000,
    },
});
```

##### `throwOnHttpErrors`

`throwOnHttpErrors` → `throwHttpErrors`. This options throws on unsuccessful HTTP status codes, for example `404`. By default, it's set to `false`.

##### `decodeBody`

`decodeBody` → `decompress`. This options decompresses the body. Defaults to `true` - please do not change this or websites will break (unless you know what you're doing!).

##### `abortFunction`

This function used to make the promise throw on specific responses, if it returned `true`. However, it wasn't that useful.

You probably want to cancel the request instead, which you can do in the following way:

```ts
const promise = gotScraping(…);

promise.on('request', request => {
    // Please note this is not a Got Request instance, but a ClientRequest one.
    // https://nodejs.org/api/http.html#class-httpclientrequest

    if (request.protocol !== 'https:') {
        // Unsecure request, abort.
        promise.cancel();

        // If you set `isStream` to `true`, please use `stream.destroy()` instead.
    }
});

const response = await promise;
```

### Removal of browser pool plugin mixing

Previously, you were able to have a browser pool that would mix Puppeteer and Playwright plugins (or even your own custom plugins if you've built any). As of this version, that is no longer allowed, and creating such a browser pool will cause an error to be thrown (it's expected that all plugins that will be used are of the same type).

### Handling requests outside of browser

One small feature worth mentioning is the ability to handle requests with browser crawlers outside the browser. To do that, we can use a combination of `Request.skipNavigation` and `context.sendRequest()`.

Take a look at how to achieve this by checking out the [Skipping navigation for certain requests](https://crawlee.dev/docs/examples/skip-navigation) example!

### Logging

Crawlee exports the default `log` instance directly as a named export. We also have a scoped `log` instance provided in the crawling context - this one will log messages prefixed with the crawler name and should be preferred for logging inside the request handler.

```ts
const crawler = new CheerioCrawler({
    async requestHandler({ log, request }) {
        log.info(`Opened ${request.loadedUrl}`);
    },
});
```

### Auto-saved crawler state

Every crawler instance now has `useState()` method that will return a state object we can use. It will be automatically saved when `persistState` event occurs. The value is cached, so we can freely call this method multiple times and get the exact same reference. No need to worry about saving the value either, as it will happen automatically.

```ts
const crawler = new CheerioCrawler({
    async requestHandler({ crawler }) {
        const state = await crawler.useState({ foo: [] as number[] });
        // just change the value, no need to care about saving it
        state.foo.push(123);
    },
});
```

### Apify SDK

The Apify platform helpers can be now found in the Apify SDK (`apify` NPM package). It exports the `Actor` class that offers following static helpers:

- `ApifyClient` shortcuts: `addWebhook()`, `call()`, `callTask()`, `metamorph()`
- helpers for running on Apify platform: `init()`, `exit()`, `fail()`, `main()`, `isAtHome()`, `createProxyConfiguration()`
- storage support: `getInput()`, `getValue()`, `openDataset()`, `openKeyValueStore()`, `openRequestQueue()`, `pushData()`, `setValue()`
- events support: `on()`, `off()`
- other utilities: `getEnv()`, `newClient()`, `reboot()`

`Actor.main` is now just a syntax sugar around calling `Actor.init()` at the beginning and `Actor.exit()` at the end (plus wrapping the user function in try/catch block). All those methods are async and should be awaited - with node 16 we can use the top level await for that. In other words, following is equivalent:

```ts
import { Actor } from 'apify';

await Actor.init();
// your code
await Actor.exit('Crawling finished!');
```

```ts
import { Actor } from 'apify';

await Actor.main(
    async () => {
        // your code
    },
    { statusMessage: 'Crawling finished!' },
);
```

`Actor.init()` will conditionally set the storage implementation of Crawlee to the `ApifyClient` when running on the Apify platform, or keep the default (memory storage) implementation otherwise. It will also subscribe to the websocket events (or mimic them locally). `Actor.exit()` will handle the tear down and calls `process.exit()` to ensure our process won't hang indefinitely for some reason.

#### Events

Apify SDK (v2) exports `Apify.events`, which is an `EventEmitter` instance. With Crawlee, the events are managed by [`EventManager`](https://crawlee.dev/api/core/class/EventManager) class instead. We can either access it via `Actor.eventManager` getter, or use `Actor.on` and `Actor.off` shortcuts instead.

```diff
-Apify.events.on(...);
+Actor.on(...);
```

> We can also get the [`EventManager`](https://crawlee.dev/api/core/class/EventManager) instance via `Configuration.getEventManager()`.

In addition to the existing events, we now have an `exit` event fired when calling `Actor.exit()` (which is called at the end of `Actor.main()`). This event allows you to gracefully shut down any resources when `Actor.exit` is called.

### Smaller/internal breaking changes

- `Apify.call()` is now just a shortcut for running `ApifyClient.actor(actorId).call(input, options)`, while also taking the token inside env vars into account
- `Apify.callTask()` is now just a shortcut for running `ApifyClient.task(taskId).call(input, options)`, while also taking the token inside env vars into account
- `Apify.metamorph()` is now just a shortcut for running `ApifyClient.task(taskId).metamorph(input, options)`, while also taking the ACTOR_RUN_ID inside env vars into account
- `Apify.waitForRunToFinish()` has been removed, use `ApifyClient.waitForFinish()` instead
- `Actor.main/init` purges the storage by default
- remove `purgeLocalStorage` helper, move purging to the storage class directly
    - `StorageClient` interface now has optional `purge` method
    - purging happens automatically via `Actor.init()` (you can opt out via `purge: false` in the options of `init/main` methods)
- `QueueOperationInfo.request` is no longer available
- `Request.handledAt` is now string date in ISO format
- `Request.inProgress` and `Request.reclaimed` are now `Set`s instead of POJOs
- `injectUnderscore` from puppeteer utils has been removed
- `APIFY_MEMORY_MBYTES` is no longer taken into account, use `CRAWLEE_AVAILABLE_MEMORY_RATIO` instead
- some `AutoscaledPool` options are no longer available:
    - `cpuSnapshotIntervalSecs` and `memorySnapshotIntervalSecs` has been replaced with top level `systemInfoIntervalMillis` configuration
    - `maxUsedCpuRatio` has been moved to the top level configuration
- `ProxyConfiguration.newUrlFunction` can be async. `.newUrl()` and `.newProxyInfo()` now return promises.
- `prepareRequestFunction` and `postResponseFunction` options are removed, use navigation hooks instead
- `gotoFunction` and `gotoTimeoutSecs` are removed
- removed compatibility fix for old/broken request queues with null `Request` props
- `fingerprintsOptions` renamed to `fingerprintOptions` (`fingerprints` -> `fingerprint`).
- `fingerprintOptions` now accept `useFingerprintCache` and `fingerprintCacheSize` (instead of `useFingerprintPerProxyCache` and `fingerprintPerProxyCacheSize`, which are now no longer available). This is because the cached fingerprints are no longer connected to proxy URLs but to sessions.

## [2.3.2](https://github.com/apify/apify-sdk-js/compare/v2.3.1...v2.3.2) (2022-05-05)

- fix: use default user agent for playwright with chrome instead of the default "headless UA"
- fix: always hide webdriver of chrome browsers

## [2.3.1](https://github.com/apify/apify-sdk-js/compare/v2.3.0...v2.3.1) (2022-05-03)

- fix: `utils.apifyClient` early instantiation (#1330)
- feat: `utils.playwright.injectJQuery()` (#1337)
- feat: add `keyValueStore` option to `Statistics` class (#1345)
- fix: ensure failed req count is correct when using `RequestList` (#1347)
- fix: random puppeteer crawler (running in headful mode) failure (#1348)
    > This should help with the `We either navigate top level or have old version of the navigated frame` bug in puppeteer.
- fix: allow returning falsy values in `RequestTransform`'s return type

## [2.3.0](https://github.com/apify/apify-sdk-js/compare/v2.2.2...v2.3.0) (2022-04-07)

- feat: accept more social media patterns (#1286)
- feat: add multiple click support to `enqueueLinksByClickingElements` (#1295)
- feat: instance-scoped "global" configuration (#1315)
- feat: requestList accepts proxyConfiguration for requestsFromUrls (#1317)
- feat: update `playwright` to v1.20.2
- feat: update `puppeteer` to v13.5.2
    > We noticed that with this version of puppeteer Actor run could crash with
    > `We either navigate top level or have old version of the navigated frame` error
    > (puppeteer issue [here](https://github.com/puppeteer/puppeteer/issues/7050)).
    > It should not happen while running the browser in headless mode.
    > In case you need to run the browser in headful mode (`headless: false`),
    > we recommend pinning puppeteer version to `10.4.0` in Actor `package.json` file.
- feat: stealth deprecation (#1314)
- feat: allow passing a stream to KeyValueStore.setRecord (#1325)
- fix: use correct apify-client instance for snapshotting (#1308)
- fix: automatically reset `RequestQueue` state after 5 minutes of inactivity, closes #997
- fix: improve guessing of chrome executable path on windows (#1294)
- fix: prune CPU snapshots locally (#1313)
- fix: improve browser launcher types (#1318)

### 0 concurrency mitigation

This release should resolve the 0 concurrency bug by automatically resetting the
internal `RequestQueue` state after 5 minutes of inactivity.

We now track last activity done on a `RequestQueue` instance:

- added new request
- started processing a request (added to `inProgress` cache)
- marked request as handled
- reclaimed request

If we don't detect one of those actions in last 5 minutes, and we have some
requests in the `inProgress` cache, we try to reset the state. We can override
this limit via `CRAWLEE_INTERNAL_TIMEOUT` env var.

This should finally resolve the 0 concurrency bug, as it was always about
stuck requests in the `inProgress` cache.

## [2.2.2](https://github.com/apify/apify-sdk-js/compare/v2.2.1...v2.2.2) (2022-02-14)

- fix: ensure `request.headers` is set
- fix: lower `RequestQueue` API timeout to 30 seconds
- improve logging for fetching next request and timeouts

## [2.2.1](https://github.com/apify/apify-sdk-js/compare/v2.2.0...v2.2.1) (2022-01-03)

- fix: ignore requests that are no longer in progress (#1258)
- fix: do not use `tryCancel()` from inside sync callback (#1265)
- fix: revert to puppeteer 10.x (#1276)
- fix: wait when `body` is not available in `infiniteScroll()` from Puppeteer utils (#1238)
- fix: expose logger classes on the `utils.log` instance (#1278)

## [2.2.0](https://github.com/apify/apify-sdk-js/compare/v2.1.0...v2.2.0) (2021-12-17)

### Proxy per page

Up until now, browser crawlers used the same session (and therefore the same proxy) for
all request from a single browser \* now get a new proxy for each session. This means
that with incognito pages, each page will get a new proxy, aligning the behaviour with
`CheerioCrawler`.

This feature is not enabled by default. To use it, we need to enable `useIncognitoPages`
flag under `launchContext`:

```ts
new Apify.Playwright({
    launchContext: {
        useIncognitoPages: true,
    },
    // ...
});
```

> Note that currently there is a performance overhead for using `useIncognitoPages`.
> Use this flag at your own will.

We are planning to enable this feature by default in SDK v3.0.

### Abortable timeouts

Previously when a page function timed out, the task still kept running. This could lead to requests being processed multiple times. In v2.2 we now have abortable timeouts that will cancel the task as
early as possible.

### Mitigation of zero concurrency issue

Several new timeouts were added to the task function, which should help mitigate the zero concurrency bug. Namely fetching of next request information and reclaiming failed requests back to the queue
are now executed with a timeout with 3 additional retries before the task fails. The timeout is always at least 300s (5 minutes), or `requestHandlerTimeoutSecs` if that value is higher.

### Full list of changes

- fix `RequestError: URI malformed` in cheerio crawler (#1205)
- only provide Cookie header if cookies are present (#1218)
- handle extra cases for `diffCookie` (#1217)
- add timeout for task function (#1234)
- implement proxy per page in browser crawlers (#1228)
- add fingerprinting support (#1243)
- implement abortable timeouts (#1245)
- add timeouts with retries to `runTaskFunction()` (#1250)
- automatically convert google spreadsheet URLs to CSV exports (#1255)

## [2.1.0](https://github.com/apify/apify-sdk-js/compare/v2.0.7...v2.1.0) (2021-10-07)

- automatically convert google docs share urls to csv download ones in request list (#1174)
- use puppeteer emulating scrolls instead of `window.scrollBy` (#1170)
- warn if apify proxy is used in proxyUrls (#1173)
- fix `YOUTUBE_REGEX_STRING` being too greedy (#1171)
- add `purgeLocalStorage` utility method (#1187)
- catch errors inside request interceptors (#1188, #1190)
- add support for cgroups v2 (#1177)
- fix incorrect offset in `fixUrl` function (#1184)
- support channel and user links in YouTube regex (#1178)
- fix: allow passing `requestsFromUrl` to `RequestListOptions` in TS (#1191)
- allow passing `forceCloud` down to the KV store (#1186), closes #752
- merge cookies from session with user provided ones (#1201), closes #1197
- use `ApifyClient` v2 (full rewrite to TS)

## [2.0.7](https://github.com/apify/apify-sdk-js/compare/v2.0.6...v2.0.7) (2021-09-08)

- Fix casting of int/bool environment variables (e.g. `APIFY_LOCAL_STORAGE_ENABLE_WAL_MODE`), closes #956
- Fix incognito pages and user data dir (#1145)
- Add `@ts-ignore` comments to imports of optional peer dependencies (#1152)
- Use config instance in `sdk.openSessionPool()` (#1154)
- Add a breaking callback to `infiniteScroll` (#1140)

## [2.0.6](https://github.com/apify/apify-sdk-js/compare/v2.0.5...v2.0.6) (2021-08-27)

- Fix deprecation messages logged from `ProxyConfiguration` and `CheerioCrawler`.
- Update `got-scraping` to receive multiple improvements.

## [2.0.5](https://github.com/apify/apify-sdk-js/compare/v2.0.4...v2.0.5) (2021-08-24)

- Fix error handling in puppeteer crawler

## [2.0.4](https://github.com/apify/apify-sdk-js/compare/v2.0.3...v2.0.4) (2021-08-23)

- Use `sessionToken` with `got-scraping`

## [2.0.3](https://github.com/apify/apify-sdk-js/compare/v2.0.2...v2.0.3) (2021-08-20)

- **BREAKING IN EDGE CASES** \* We removed `forceUrlEncoding` in `requestAsBrowser` because we found out that recent versions of the underlying HTTP client `got` already encode URLs
  and `forceUrlEncoding` could lead to weird behavior. We think of this as fixing a bug, so we're not bumping the major version.
- Limit `handleRequestTimeoutMillis` to max valid value to prevent Node.js fallback to `1`.
- Use `got-scraping@^3.0.1`
- Disable SSL validation on MITM proxie
- Limit `handleRequestTimeoutMillis` to max valid value

## [2.0.2](https://github.com/apify/apify-sdk-js/compare/v2.0.1...v2.0.2) (2021-08-12)

- Fix serialization issues in `CheerioCrawler` caused by parser conflicts in recent versions of `cheerio`.

## [2.0.1](https://github.com/apify/apify-sdk-js/compare/v2.0.0...v2.0.1) (2021-08-06)

- Use `got-scraping` 2.0.1 until fully compatible.

## [2.0.0](https://github.com/apify/apify-sdk-js/compare/v1.3.4...v2.0.0) (2021-08-05)

- **BREAKING**: Require Node.js >=15.10.0 because HTTP2 support on lower Node.js versions is very buggy.
- **BREAKING**: Bump `cheerio` to `1.0.0-rc.10` from `rc.3`. There were breaking changes in `cheerio` between the versions so this bump might be breaking for you as well.
- Remove `LiveViewServer` which was deprecated before release of SDK v1.