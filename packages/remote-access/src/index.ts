export interface FrpcConfig {
  serverAddr: string;
  serverPort: number;
  token: string;
  localHttpsPort: number;
  publicHttpsPort: number;
}

export interface LocalTlsConfig {
  domain: string;
  httpsPort: number;
  gatewayPort: number;
  dnsProvider: string;
  dnsProviderArgs: string[];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

function validatePort(port: number, name: string): void {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be an integer between 1 and 65535.`);
  }
}

function validateDomain(domain: string): void {
  if (
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(domain) ||
    domain.includes("..")
  ) {
    throw new Error("A plain DNS hostname is required.");
  }
}

export function buildFrpcToml(config: FrpcConfig): string {
  validatePort(config.serverPort, "serverPort");
  validatePort(config.localHttpsPort, "localHttpsPort");
  validatePort(config.publicHttpsPort, "publicHttpsPort");
  if (!config.token.trim()) throw new Error("frp token is required.");

  return [
    `serverAddr = ${tomlString(config.serverAddr)}`,
    `serverPort = ${config.serverPort}`,
    "",
    'auth.method = "token"',
    `auth.token = ${tomlString(config.token)}`,
    "",
    "transport.tls.enable = true",
    "",
    "[[proxies]]",
    'name = "canopy-studio-https"',
    'type = "tcp"',
    'localIP = "127.0.0.1"',
    `localPort = ${config.localHttpsPort}`,
    `remotePort = ${config.publicHttpsPort}`,
    "",
  ].join("\n");
}

export function buildLocalCaddyfile(config: LocalTlsConfig): string {
  validateDomain(config.domain);
  validatePort(config.httpsPort, "httpsPort");
  validatePort(config.gatewayPort, "gatewayPort");
  const provider = config.dnsProvider.trim();
  if (!/^[a-z0-9_-]+$/i.test(provider)) {
    throw new Error("dnsProvider must be a Caddy DNS module name.");
  }
  const args = config.dnsProviderArgs.map(tomlString).join(" ");

  return [
    "https://" + config.domain + ":" + config.httpsPort + " {",
    `  reverse_proxy 127.0.0.1:${config.gatewayPort}`,
    "  tls {",
    `    dns ${provider}${args ? ` ${args}` : ""}`,
    "  }",
    "}",
    "",
  ].join("\n");
}

export function redactFrpLogLine(line: string): string {
  return line
    .replace(/(auth\.token\s*=\s*).+/gi, "$1<redacted>")
    .replace(/(token=)[^&\s]+/gi, "$1<redacted>");
}
