use tiktools_plugin_sdk::prelude::*;

#[derive(Default)]
struct ExamplePlugin;

impl Plugin for ExamplePlugin {
    fn action(
        &mut self,
        _context: &PluginContext,
        _call: ActionCall,
    ) -> PluginResult<ActionResult> {
        Ok(ActionResult::summary("Hello from the example plugin"))
    }
}

tiktools_process_plugin!(ExamplePlugin);
