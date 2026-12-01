# Canopy Studio cloud router

The public server only runs open-source `frps`. It forwards TCP port `443` to
the user's local Caddy service and does not terminate application TLS, host the
Canopy Studio web UI, or store conversations.

## Files

- `frps/frps.toml.example`: server-side routing configuration.
- `systemd/canopy-studio-frps.service`: process supervision example.

## Deployment outline

1. Create a DNS record pointing the Canopy Studio hostname at the server.
2. Install a pinned `frps` release under `/usr/local/bin`.
3. Copy the example config to `/etc/canopy-studio/frps.toml`.
4. Inject a high-entropy token from the server's secure configuration store.
5. Install the systemd unit and enable it.
6. Allow inbound `443` and the frp control port from the security group.
7. Keep SSH source-restricted and do not open local ports such as `4310`.

Do not commit a real token or generated server configuration.

The public server is intentionally stateless with respect to Canopy Studio. Repository,
authentication, WebSocket, and Codex data remain on the user's machine.
