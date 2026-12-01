import { describe, expect, it } from "vitest";
import {
  buildFrpcToml,
  buildLocalCaddyfile,
  redactFrpLogLine,
} from "../src";

describe("remote access configuration", () => {
  it("generates a local frpc TCP proxy", () => {
    const toml = buildFrpcToml({
      serverAddr: "canopy-studio.example.com",
      serverPort: 7000,
      token: "secret-token",
      localHttpsPort: 8443,
      publicHttpsPort: 443,
    });
    expect(toml).toContain('type = "tcp"');
    expect(toml).toContain("localPort = 8443");
    expect(toml).toContain("remotePort = 443");
  });

  it("generates local TLS termination with a DNS challenge", () => {
    const caddyfile = buildLocalCaddyfile({
      domain: "canopy-studio.example.com",
      httpsPort: 8443,
      gatewayPort: 4310,
      dnsProvider: "cloudflare",
      dnsProviderArgs: ["{env.CF_API_TOKEN}"],
    });
    expect(caddyfile).toContain("https://canopy-studio.example.com:8443");
    expect(caddyfile).toContain("reverse_proxy 127.0.0.1:4310");
  });

  it("redacts tokens from captured logs", () => {
    expect(redactFrpLogLine("auth.token=abc123")).not.toContain("abc123");
  });
});
