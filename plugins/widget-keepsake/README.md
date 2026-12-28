# 窗边纪念物 / Keepsakes

`widget-keepsake` registers the public S0 widget `keepsake`. The two original,
procedural S8 assets are `asset://forma/star-lantern@1` and
`asset://forma/moon-chime@1`. No downloaded geometry or remote requests are used.
Their code and designs are offered under MITNC-1.0.

The S8 `widget.config` selects `shape` (`star` or `moon`), six-digit hex
`metal` and `glow` colours, and optionally `points` (5–8) or `tubes` (3–7).
A new URI can use the same widget with its own parameters. `position: [x,z]`
places the sculpture on a desk relative to the host's desk origin. Setting
`anchor: "loop"` exposes the top loop as the attachment point. In the co-built
home, the `window_hook` widget uses the world's `window_hook` anchor; elsewhere
it stays on the desk. The sculpture origin is at its bottom and its loop is
0.665 m above that origin.

The existing rule engine owns behaviour: the widget reads
`view.environment.lampGlow` to set the core emission and point light, without
writing state. Geometry and materials are released on replacement or disposal.
