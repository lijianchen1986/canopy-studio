# Canopy Studio local edge

The local edge is responsible for HTTPS termination and the outbound reverse
tunnel.

## Caddy

- Listen on local `8443`.
- Reverse proxy to `agentd` on `127.0.0.1:4310`.
- Terminate TLS locally.
- Obtain and renew certificates with a DNS challenge.
- Keep certificate private keys on the local machine.

## frpc

- Connect outbound to the public `frps`.
- Forward public TCP `443` to local Caddy `8443`.
- Use the same high-entropy token as the server.
- Store generated configuration and secrets outside the repository.

Canopy Studio's future `@canopy-studio/remote-access` integration will generate these files,
start the processes, monitor health, and redact secrets from captured logs.
