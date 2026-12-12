use std::process::{Command, Stdio};
use tiktools_plugin_sdk::prelude::PluginCall;
use tiktools_plugin_sdk::tiktools_plugin_api::{
    read_frame, write_frame, PluginRequest, PluginResponse, METHOD_CALL,
    TIKTOOLS_PLUGIN_PROTOCOL_VERSION,
};

#[test]
fn process_macro_handles_a_framed_action() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_example-process-plugin"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let call = PluginCall::action(
        serde_json::json!({"typeId": "example.hello"}),
        serde_json::json!({}),
    );
    let request = PluginRequest::new(
        "example-1",
        METHOD_CALL,
        serde_json::to_value(call).unwrap(),
    );
    let mut stdin = child.stdin.take().unwrap();
    write_frame(&mut stdin, &request).unwrap();
    drop(stdin);
    let response: PluginResponse = read_frame(&mut child.stdout.take().unwrap()).unwrap();
    assert_eq!(response.protocol_version, TIKTOOLS_PLUGIN_PROTOCOL_VERSION);
    assert_eq!(response.id, "example-1");
    assert!(response.ok, "{:?}", response.error);
    assert_eq!(
        response.result.unwrap()["summary"],
        "Hello from the example plugin"
    );
    assert!(child.wait().unwrap().success());
}

#[test]
fn manifest_declares_the_example_binary_and_action() {
    use tiktools_plugin_sdk::tiktools_plugin_api::{PluginManifest, PluginRuntimeKind};

    let manifest = PluginManifest::from_json_str(include_str!("../plugin.json")).unwrap();
    assert_eq!(manifest.id, "example");
    assert_eq!(manifest.runtime, PluginRuntimeKind::Process);
    assert_eq!(manifest.entry, "example-process-plugin");
    assert_eq!(manifest.action_types[0]["id"], "example.hello");
    assert!(manifest.validate_compatibility().is_ok());
}
