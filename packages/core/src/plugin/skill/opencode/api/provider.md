# provider

## GET /api/provider/{providerID}/pool

Read configured account membership and sanitized selection state without credential values.

Returns: `{ location: Location.PublicRef; data: AccountPool.Status }`

## GET /api/provider

Retrieve active AI providers so clients can show provider availability and configuration.

Returns: `{ location: Location.PublicRef; data: Provider.Info[] }`

## GET /api/provider/{providerID}

Retrieve a single AI provider so clients can inspect its availability and endpoint settings.

Returns: `{ location: Location.PublicRef; data: Provider.Info }`

## Types

- `AccountPool.Status`: `{ integrationID: string; enabled: boolean; strategy: "round-robin"; paused: boolean; lastSelectedCredentialID: string; accounts: { credentialID, enabled, failure, authInvalid, cooldownUntil, observedAt }[] }`
- `Location.PublicRef`: `{ directory: string }`
- `Provider.Info`: `{ id, canonical, integrationID, name, activation, package, compatibility, settings, headers, body, experimental }`
