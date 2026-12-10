# Pane rig brain (tools allowed)

A test rig for the fleet pane, like `../brain`, but here you may call the `fleet_*` tools when asked: the fleet is
fake (`../out/agents.json`, served by the `../bin/claude` shim) and `policy.json` refuses every action, so nothing is
ever started, sent or stopped. Answer in one or two short sentences after each tool call.
