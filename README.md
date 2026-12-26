# TikTools plugin SDK

Rust contracts and runtime helpers for building plugins for [TikTools](https://github.com/RemakeLive/TikTools-app). This workspace extracts the plugin crates from the application at commit `58fa6aa073b3a50100a682d883710c4a8a8a97bc`, retaining their 4.7.0 versions, protocol and native ABI. Match the SDK revision to your target host: the crate version alone does not guarantee compatibility with every TikTools release.

- `tiktools-plugin-api`: manifests, versioned messages, framing and native ABI types.
- `tiktools-plugin-sdk`: the `Plugin` trait, typed calls and process/native adapters.
- `tiktools-plugin-macros`: entry-point macros, re-exported by the SDK.
- `tiktools-plugin-store`: typed document and file storage shared with the host.

The workspace also includes a test-only loopback route server and the fixtures used by the original contract tests. Rust 1.100 or newer is required.

## Build a process plugin

For local integration, point `Cargo.toml` at the SDK workspace checkout:

```toml
[dependencies]
tiktools-plugin-sdk = { path = "../tiktools-plugin-sdk/crates/tiktools-plugin-sdk" }
```

When the SDK revision is on GitHub, depend on its tested commit:

```toml
[dependencies]
tiktools-plugin-sdk = { git = "https://github.com/RemakeLive/tiktools-plugin-sdk.git", rev = "REVISION" }
```

Implement the trait and export the process entry point:

```rust
use tiktools_plugin_sdk::prelude::*;

#[derive(Default)]
struct Hello;

impl Plugin for Hello {
    fn action(&mut self, _: &PluginContext, _: ActionCall) -> PluginResult<ActionResult> {
        Ok(ActionResult::summary("Hello from the plugin"))
    }
}

tiktools_process_plugin!(Hello);
```

The host communicates with this process over framed stdin/stdout. Send diagnostic output to stderr. The [example implementation](examples/process-plugin/src/main.rs) includes a [manifest](examples/process-plugin/plugin.json) and a [protocol test](examples/process-plugin/tests/protocol.rs). Build it with `cargo build -p example-process-plugin --locked` and package the executable at the path selected by the manifest. When staging manually on Windows, set the entry to `example-process-plugin.exe`. For native plugins, `tiktools_export_native_plugin!` exposes the versioned C ABI. See the [native macro tests](crates/tiktools-plugin-sdk/tests/native_macro.rs).

## Features

The SDK has no default features. `http-client` enables the HTTP helper with reqwest's rustls provider; `providers` adds native package download and staging support and includes `http-client`. For an embedding application that installs its own rustls provider, the corresponding `http-client-no-provider` and `providers-no-provider` features leave provider installation to the application. Select the pair appropriate for your runtime. The API, macros and store do not need these features.

## Development

Run checks sequentially on memory-constrained machines:

```sh
cargo fmt --all -- --check
cargo test --workspace --locked
cargo test -p tiktools-plugin-sdk --features providers --locked
cargo check -p tiktools-plugin-sdk --features providers-no-provider --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
```

The workspace `Cargo.lock` is checked in for reproducible development and CI.

### Forge codegen pilot

The usual Rust CI job remains the Rust 1.100.0 LLVM compatibility check.
After it passes a pull request, the existing workflow runs an additional
Linux x86-64 pilot with [Forge v0.2.0](https://github.com/0xtlt/forge/releases/tag/v0.2.0)
and Rust 1.100.1 only when the tested merge changes Rust code, Cargo settings,
Rust fixtures, or the compiler pilot itself. Documentation-only PRs and push
runs do not run the compiler. A small, separate PR job reads only the Git
diff before the Forge job; it does not run any Cargo commands. Concurrent
attempts for the same tested revision can replace each other, but an older
revision cannot cancel a newer one. The optional check is independent of LLVM and stops
within 10 minutes, including setup. It never substitutes for the LLVM check.

To explicitly run just the pilot, choose **Rust → Run workflow** and enable
**forge**. The lane disables shared compiler caching and fails rather than
falling back to LLVM for target code. Forge may still use LLVM to build host
tools and use LLVM's prebuilt standard library. This pilot does not change SDK
release artifacts or the minimum supported Rust version.

## License

[MIT](LICENSE), copyright 2026 nglmercer.

## Web plugin packages

- `@tiktools/plugin-sdk`: TypeScript guest helpers, the manifest schema and shared plugin ID corpus.
- `@tiktools/plugin-ui`: Vue and DOM components, the broker client and the tour integration. TikTools retains control of the broker and supplies these modules to installed plugin frames. Packaging the SDK for authoring does not grant a plugin any additional permissions.

Install both packages from a versioned [GitHub release](https://github.com/RemakeLive/tiktools-plugin-sdk/releases). No app checkout or npm publication is required:

```sh
bun add \
  https://github.com/RemakeLive/tiktools-plugin-sdk/releases/download/web-sdk-v4.0.6-ui-v4.4.8/tiktools-plugin-sdk-4.0.6.tgz \
  https://github.com/RemakeLive/tiktools-plugin-sdk/releases/download/web-sdk-v4.0.6-ui-v4.4.8/tiktools-plugin-ui-4.4.8.tgz
```

The GitHub tag includes both independently versioned packages: `web-sdk-v<SDK version>-ui-v<UI version>`. Push the matching tag from a reviewed commit to publish the two verified CI-built tarballs and `SHA256SUMS.txt`. Existing releases are not overwritten. npm publication is deferred.

Run `bun ci`, `bun run check:web`, then `bun run pack:web`. Verify with `python3 scripts/check-web-artifacts.py artifacts`. After reviewing intentional package changes, use `--write` to refresh the content hashes and commit only the pins. The resulting tarballs are versioned independently from the Rust crates. Update the app and plugin catalog to the same exact artifact revision; do not pin a moving branch. Test the packaged exports, host packaging and the catalog before removing the prior pin. The app owns the host security policy; none of its runtime is published here.

### Offline plugin host

Run `bun ci` and `bun run pack:host` to build the static browser modules in `host-artifacts/`
for the desktop and local-web hosts. Publish the resulting
`tiktools-plugin-ui-host-<UI version>.tgz` plus SHA256SUMS.txt on GitHub
under `web-host-v<UI version>` at the matching SDK revision. Keep published
versions immutable. The package contains Vue, the standalone legacy broker,
the shared plugin-ui modules, the tour bundle and their license notices.

## Browser sources and WebViews

[Overlay SDK](overlay-sdk/README.md) provides display projections, a source adapter and a read-only local browser viewer. From this checkout run `bun ci`, `bun run check:overlay` and `bun run pack:overlay`. Publish its archive and SHA256SUMS.txt on the matching overlay-sdk-v<version> GitHub release.
