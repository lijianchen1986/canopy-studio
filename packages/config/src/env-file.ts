import fs from "node:fs";
import path from "node:path";

const ENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/;

function parseValue(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"')) {
    try {
      const end = JSON.parse(trimmed);
      return typeof end === "string" ? end : trimmed;
    } catch {
      return trimmed.replace(/^"|"$/g, "");
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function formatValue(value: string): string {
  return /^[A-Za-z0-9_./:@\\-]*$/.test(value)
    ? value
    : JSON.stringify(value);
}

export function readEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const result: Record<string, string> = {};
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = ENV_LINE.exec(line);
    if (match) result[match[1]] = parseValue(match[2]);
  }
  return result;
}

export function updateEnvFile(
  filePath: string,
  updates: Record<string, string | undefined>,
): void {
  const existing = fs.existsSync(filePath)
    ? fs.readFileSync(filePath, "utf8")
    : "";
  const pending = new Map(
    Object.entries(updates).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  const lines = existing.split(/\r?\n/).map((line) => {
    const match = ENV_LINE.exec(line);
    if (!match || !pending.has(match[1])) return line;
    const value = pending.get(match[1]) ?? "";
    pending.delete(match[1]);
    return `${match[1]}=${formatValue(value)}`;
  });
  for (const [key, value] of pending) {
    lines.push(`${key}=${formatValue(value)}`);
  }
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, `${lines.join("\n")}\n`, "utf8");
  fs.renameSync(temporaryPath, filePath);
}
