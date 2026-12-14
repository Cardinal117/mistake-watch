# Design

SpacetimeDB owns playback. Send initialStatus playing with a direct selection. Omission means paused. Keep YouTube queue selection paused until prepared. Regenerate clients and check rollout compatibility before release. Sample every event clock before batching snapshot reads.

Only the authorized session creator receives a short-lived in-memory bootstrap shortcut. Worker checks membership on the existing authorization path. Never store credentials in live state. Share concurrent authorization by the existing credential-specific key only.

## UX architecture gate

Use one room header for mode, settings and exit. Keep Now Playing, Catalogue, YouTube & Links and Queue together across Cinema and Browse. Keep the player mounted and use existing artwork, surfaces, contrast and compact controls. This supersedes the older TASK-027 hidden navigation on these screens. Search belongs in Browse and docking belongs in Cinema. Fullscreen YouTube keeps provider controls accessible and reveals synced controls on demand. Preserve leave confirmation, guest limits, keyboard access and narrow-screen reachability.
