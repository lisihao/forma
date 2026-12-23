# Versioned asset sessions

`AssetSession` binds each article in an existing `SceneScript` to a resource-independent `AssetBinding`. Every article must have exactly one binding. Each binding supplies an opaque nonempty digest and an ordered, unique set of stable part keys with validated spatial proxies. The source is responsible for assigning persistent keys and verifying the digest against its bytes; this API does not inspect GLB or calculate a digest. A digest reused for different binding data is rejected during a session.

```ts
const session = new AssetSession(script, { chair: binding })
const before = session.workspace // isolated Workspace for state, projection and rendering
session.apply({ op: 'move', id: 'i1', pose: { x: 2, z: 1, yaw: 0 } })
const preview = await session.prepare('chair', loadBinding())
// Show preview.state and preview.bindings; the committed session is unchanged.
session.commit(preview)
session.undo()
session.redo()
const portable = session.save()
const restored = AssetSession.reopen(portable)
```

Use `session.apply` for all edits; the workspace getter is a fresh isolated copy and changes to it do not commit. Revisions share a bounded history with ordinary actions. A pending preview belongs to one session, revision and latest request; any session action, undo, redo, or newer request invalidates it, even if the world subsequently looks identical. Failed validation leaves the committed session unchanged.

A replacement must retain exactly the same part keys and normalized proxies, allowing order and digest to change. This deliberately rejects changed dimensions and other proxy changes; no compatibility override is currently provided. Stable keys are an upstream identity assertion: the session cannot detect a source that reuses an identical key and proxy for a different semantic object. Detached parts in the current layout and every saved tool memory are remapped by owner article and stable part key; host instance and basket ownership stay unchanged. The transformed save is validated against the new Workspace definition before commit.

The versioned export contains the current script definition, bindings and Workspace save. Reopen validates its format, complete binding set, definition and Workspace dependencies and state. History and the prior digest registry are not persisted. This format is validation, not authentication: a party able to alter all fields can construct a different valid export; trusted storage or external integrity checks remain the caller's responsibility.
