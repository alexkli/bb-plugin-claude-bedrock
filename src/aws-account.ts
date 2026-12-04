// Names the AWS account behind the Bedrock credential, for the provider usage
// panel ("AWS my-alias (123456789012)"). Bedrock API keys carry the account:
// a long-term key ("ABSK" + base64 of "BedrockAPIKey-…-at-<account>:<secret>")
// names it, a short-term key ("bedrock-api-key-" + base64 of a presigned URL)
// holds an access key id, which encodes it. Profiles and the credential chain
// ask the aws CLI (sts get-caller-identity, plus the IAM alias when allowed).
// Only the account id ever leaves these functions, never key material.

import { execFile } from "node:child_process";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** The account id an access key id (AKIA…/ASIA…) encodes, or null for an older or unknown id. */
export function accountFromAccessKeyId(accessKeyId: string): string | null {
  if (!/^(AKIA|ASIA)[A-Z2-7]{16}$/.test(accessKeyId)) return null;
  let bits = 0n;
  for (const char of accessKeyId.slice(4)) bits = (bits << 5n) | BigInt(BASE32.indexOf(char));
  // 80 bits; the account is bits 1-40 of the leading 48 (after one flag bit)
  const head = bits >> 32n;
  const account = (head & 0x7fffffffff80n) >> 7n;
  return account > 0n ? account.toString().padStart(12, "0") : null;
}

function decodeBase64(value: string): string {
  try {
    return Buffer.from(value, "base64").toString("utf8");
  } catch {
    return "";
  }
}

/** The account id a Bedrock API key belongs to, or null when the key does not say. */
export function accountFromApiKey(apiKey: string): string | null {
  const key = apiKey.trim();
  if (key.startsWith("ABSK")) {
    return /-at-(\d{12}):/.exec(decodeBase64(key.slice(4)))?.[1] ?? null;
  }
  if (key.startsWith("bedrock-api-key-")) {
    let url = decodeBase64(key.slice("bedrock-api-key-".length));
    try {
      url = decodeURIComponent(url);
    } catch {
      // keep it encoded
    }
    const accessKeyId = /X-Amz-Credential=([A-Z0-9]+)\//.exec(url)?.[1];
    return accessKeyId ? accountFromAccessKeyId(accessKeyId) : null;
  }
  return null;
}

/** The panel label for an account: "AWS 123456789012", or "AWS alias (123456789012)". */
export function awsLabel(account: string, alias: string | null = null): string {
  return alias ? `AWS ${alias} (${account})` : `AWS ${account}`;
}

// bb's server may run with a minimal PATH (launched from the Dock)
const PATH = [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].filter(Boolean).join(":");

function aws(args: string[], profile: string): Promise<string | null> {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH, AWS_PAGER: "" };
  if (profile) env.AWS_PROFILE = profile;
  return new Promise((resolve) => {
    execFile("aws", [...args, "--output", "text"], { env, timeout: 10_000 }, (error, stdout) => {
      const text = String(stdout ?? "").trim();
      resolve(error || !text || text === "None" ? null : text);
    });
  });
}

async function accountFromCli(profile: string): Promise<string | null> {
  const [account, alias] = await Promise.all([
    aws(["sts", "get-caller-identity", "--query", "Account"], profile),
    aws(["iam", "list-account-aliases", "--query", "AccountAliases[0]"], profile),
  ]);
  return account && /^\d{12}$/.test(account) ? awsLabel(account, alias) : null;
}

const cache = new Map<string, { label: Promise<string | null>; until: number }>();

/**
 * The usage panel label for the credential the plugin uses, or null when the
 * account cannot be told. `cacheKey` names the credential (the ledger's
 * accountId); CLI lookups are cached for an hour, failures for five minutes.
 */
export async function awsAccountLabel(cacheKey: string, apiKey: string | null, profile: string): Promise<string | null> {
  if (apiKey) {
    const account = accountFromApiKey(apiKey);
    return account ? awsLabel(account) : null;
  }
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.until > now) return hit.label;
  const label = accountFromCli(profile.trim());
  cache.set(cacheKey, { label, until: now + 5 * 60_000 });
  label.then((value) => {
    if (value !== null && cache.get(cacheKey)?.label === label) cache.set(cacheKey, { label, until: Date.now() + 60 * 60_000 });
  });
  return label;
}
