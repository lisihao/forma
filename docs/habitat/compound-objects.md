# Compound assembly objects

An assembly can publish addressable components without changing its ordered build steps. In `design.components`, declare `{ id, title, parameters }`, where `parameters` lists existing numeric design parameter keys. Mark each corresponding piece with `component: id`. IDs are unique across components and step IDs. Each component needs at least one piece; each parameter can belong to at most one component and component-bound parameters may only occur in that component's piece expressions. Unbound parameters remain global. All bounds and step validation on design parameters apply.

The component graph publishes visible components as `owner--id`, with `partOf` pointing to the assembly root, numerical state for its declared parameters, and `set_parameter` when parameters are present. A component appears once one of its pieces has been built. Its bounds and anchor come from the actual visible compiled pieces, after the root's rotation and scale; translating the root translates the component. Step entities remain available for compatibility.

Use `reviseAssemblyComponent(draft, ownerId, componentId, values)` within a Habitat edit, or `editAssemblyComponent(session, ownerId, componentId, values, group?)` for a session edit. The component ID is the local declaration ID, not the combined graph ID. The operation checks component capabilities and declared parameters, then uses the existing assembly validation and mutation path. Session edits use the same undo, redo and archive as the rest of the Habitat project. Invalid, invisible, shared, unknown or out-of-range targets fail before adoption. A component is not a free-standing object: only explicitly mapped numeric parameters can be edited.

`seaside-residence.world.json` demonstrates a window, door and sofa, each driving actual geometry. A piece may also declare a local `pivot` vector relative to its unrotated center; the compiler rotates around that fixed point and emits the transformed center and rotation used by both rendering and geometry consumers. The example door uses a side pivot and the adjacent pieces leave a physical opening. These primitives alone do not declare semantic room boundaries.

## Triangular prisms

`shape: "prism"` is a solid triangular prism. In its local X–Y plane the vertices are `(-width/2, -height/2)`, `(width/2, -height/2)` and `(0, height/2)`. The prism extends from `-depth/2` to `+depth/2` along Z. Its `at` is the center of the bounding box, and `size`, `rotate`, `pivot`, repeats and finish use the same rules as other pieces. This shape is general and can form gables or other triangular solids.

## Rectangular pyramids

`shape: "pyramid"` is a solid rectangular pyramid with base corners `(±width/2, -height/2, ±depth/2)` and apex `(0, height/2, 0)`. Its `at` is the bounding box center. `size`, `rotate`, `pivot`, repeats and finish work as for other pieces.
