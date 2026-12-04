import { describe, expect, it } from "vitest";
import { accountFromAccessKeyId, accountFromApiKey, awsAccountLabel, awsLabel } from "../src/aws-account";

const SHORT_TERM_URL =
  "bedrock.amazonaws.com/?Action=CallWithBearerToken&X-Amz-Algorithm=AWS4-HMAC-SHA256" +
  "&X-Amz-Credential=ASIAQNZGKIQY56JQ7WML%2F20250101%2Fus-east-1%2Fbedrock%2Faws4_request&Version=1";

describe("aws account", () => {
  it("decodes the account from an access key id", () => {
    expect(accountFromAccessKeyId("ASIAQNZGKIQY56JQ7WML")).toBe("029608264753");
    expect(accountFromAccessKeyId("not-a-key")).toBeNull();
  });

  it("reads the account from long-term and short-term Bedrock API keys", () => {
    const longTerm = "ABSK" + Buffer.from("BedrockAPIKey-ab12-at-123456789012:c2VjcmV0").toString("base64");
    expect(accountFromApiKey(longTerm)).toBe("123456789012");
    expect(accountFromApiKey("bedrock-api-key-" + Buffer.from(SHORT_TERM_URL).toString("base64"))).toBe("029608264753");
    expect(accountFromApiKey("something-else")).toBeNull();
  });

  it("labels the account for the usage panel", async () => {
    expect(awsLabel("123456789012")).toBe("AWS 123456789012");
    expect(awsLabel("123456789012", "team-dev")).toBe("AWS team-dev (123456789012)");
    const longTerm = "ABSK" + Buffer.from("BedrockAPIKey-ab12-at-123456789012:c2VjcmV0").toString("base64");
    expect(await awsAccountLabel("key:abc", longTerm, "")).toBe("AWS 123456789012");
  });
});
