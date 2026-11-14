import { getSecret, hasSecret, MCP_TOKEN, setSecret } from "../secrets";

/** A new random bearer token (256 bits, hex) stored in the credential store. The Rust server reads it on every request. */
export async function regenerateToken(): Promise<string> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  await setSecret(MCP_TOKEN, token);
  return token;
}

/** The token, created on first use. Shown only inside the registration command on the MCP page. */
export async function ensureToken(): Promise<string> {
  return (await hasSecret(MCP_TOKEN)) ? getSecret(MCP_TOKEN) : regenerateToken();
}
