# TikTools plugin authoring toolchain (pilot)

This isolated workspace tests RemakeLive/TikTools-app issue #237. It contains the
authoring and packaging toolchain only; do not replace the app's runtime or
production release workflow with it yet.

Build on Linux with Rust 1.100 or newer:

```sh
cargo build --locked -p tiktools-plugin-devkit --bin tiktools-plugin
cargo build --locked -p tiktools-toolchain
```

From an independent plugin catalog checkout pinned to the standalone Rust SDK,
build a real first-party plugin and use the authoring CLI:

```sh
cargo build --locked -p tiktools-remote-control-plugin
/path/to/tiktools-plugin pack plugins/remote-control \
  --entry target/debug/tiktools-remote-control-plugin --out-dir /tmp/pilot-packages
/path/to/tiktools-plugin dev stage plugins/remote-control \
  --entry target/debug/tiktools-remote-control-plugin --into /tmp/pilot-stage
```

Check for generated CSS and compiled App.vue.js under the staged plugin cache.
Use an isolated TIKTOOLS_HOME to install and start the archive. No release keys,
published packages, cloud sessions or externally accessible services are
needed. A green Linux stage/install/start does not verify Windows or the live
Cloud actions or justify changing the production release dependency.
