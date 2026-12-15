# bb-plugin-claude-bedrock

**Claude Code on Amazon Bedrock** as its own provider in [bb](https://getbb.app): Claude
Code running against **Amazon Bedrock**, next to bb's normal Claude Code
provider, which keeps using your Anthropic login.

It is bb's own Claude Code provider, so Bedrock threads get everything a normal
Claude Code thread has in bb: plan mode, approvals and permission modes,
subagents and workflows, skills, rewind and fork, compaction and the context
meter. Only the backend differs.

## Screenshots

**Claude Code on Amazon Bedrock** in the model picker, with the Bedrock models Claude
Code reports, and its estimated spend in the Provider usage panel (bottom
left):

![Model picker for Claude Code on Amazon Bedrock listing Fable 5.2, Sonnet 5.5, Opus 5.5 and other Bedrock models; the Provider usage panel shows this month and today against the budget](docs/models.png)

The plugin settings are organized into four sections: **AWS Bedrock** (API key,
region, AWS profile), **Usage** (monthly budget and price factor), **Claude
Code** (bb's standard Claude Code options), and **Additional options**
(**Prompt on sandbox escape**). Code Mode is a per-thread toggle in the
model picker.

![Claude Code on Amazon Bedrock settings](docs/settings.png)

## Requirements

- bb 0.52 or later.
- [Claude Code](https://claude.com/claude-code) installed on the machine (`claude`).
- Access to the Anthropic models on Amazon Bedrock, with a
  [Bedrock API key](https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys.html)
  or AWS credentials that Claude Code can use (see
  [Claude Code on Amazon Bedrock](https://docs.claude.com/en/docs/claude-code/amazon-bedrock)).

## Setup

1. Install the plugin. From a clone:

   ```sh
   git clone https://github.com/alexkli/bb-plugin-claude-bedrock.git
   cd bb-plugin-claude-bedrock
   npm install
   bb plugin build
   bb plugin install .
   ```

2. Open Settings → Plugins → **Claude Code on Amazon Bedrock** and set:
   - **Bedrock API key**. Stored in a `0600` secret file (never in the database
     or sent back to the frontend). Without it, the
     plugin uses the macOS keychain item `claude-bedrock-token` if present
     (`security add-generic-password -a "$USER" -s claude-bedrock-token -w`),
     else the normal AWS credential chain; set **AWS profile** for that.
   - **AWS region**, default `us-east-1`.

3. Pick **Claude Code on Amazon Bedrock** in a new thread.

## Usage entry

The plugin adds estimated spend for `claude-bedrock` to bb's Provider usage
panel and footer: this month and today, against a monthly budget. Today's
budget is the monthly budget divided by the days in the month.

- **Monthly budget (USD)**, default 100.
- **Price factor**, default 1 (list price). For a negotiated Bedrock discount
  or markup, e.g. 0.8 for 20% below list. It also applies to the session cost
  in each thread.

Each thread also shows its own cost: the context-window indicator under the
prompt lists it as **Session cost** in its popup, updated after every turn
(the session's running cost from the ledger below, times the price factor).

The numbers are Claude Code's own list-price cost estimates, not your AWS bill.
bb's Claude Code bridge reports no cost, so the plugin records it itself: `bin/claude-bedrock` runs the real `claude` behind
`bin/claude-cost-tap.mjs`, which passes Claude Code's output through unchanged
and appends each session's running cost to
`${XDG_STATE_HOME:-~/.local/state}/claude-bedrock/cost.jsonl` (src
`bb-claude-code`). That ledger is shared with the Claude Code on Amazon Bedrock (ACP)
plugin and other tools. Each line names the Bedrock credential it was spent
with: a 12-character SHA-256 fingerprint of the API key (never the key), or
the AWS profile. The usage entry counts all lines for the credential this
plugin uses, whatever wrote them, so the budget covers everything spent with
that API key on this machine. Lines from before credentials were recorded
count for every credential. Recording needs Node.js on
the machine; without it, `claude` runs directly and nothing is recorded.

## How it works

`vendor/provider-claude-code` is bb's built-in Claude Code provider
(`plugins/provider-claude-code` in [get-bb/bb](https://github.com/get-bb/bb),
MIT), copied at a bb release; `vendor/UPSTREAM` names the tag and commit.
Its only local edits are in `patches/provider-claude-code.patch` (the
`promptOnSandboxEscape` and `codeMode` plumbing), which every sync re-applies. bb maintains that plugin as forkable: a copy builds and tests with
public packages only.

This plugin's own code is small and sits outside `vendor/`:

- `server.ts` runs the upstream plugin with a slightly changed plugin API
  instead of patching its `server.ts`. `src/declaration.ts` gives the provider
  its own id (`claude-bedrock`), name, icon and sign-in copy, and drops what
  only applies to a claude.ai login: guided sign-in, the claude.ai usage entry,
  the OAuth token passthrough and fast mode. Upstream's settings are kept in
  `src/settings.ts` and rendered in their own section in `app.tsx` alongside the
  AWS Bedrock, Usage, and Additional options sections. In place of upstream's
  claude.ai usage entry, the plugin registers its own (`src/usage.ts`).
- The server contributes this provider's environment: `CLAUDE_CODE_USE_BEDROCK=1`,
  `AWS_REGION`, `AWS_PROFILE` if set, where to find the API key, and
  `BB_CLAUDE_CODE_EXECUTABLE` pointing at `bin/claude-bedrock`. That wrapper
  sets `AWS_BEARER_TOKEN_BEDROCK` from the `0600` secret file
  (`CLAUDE_BEDROCK_KEY_FILE`) or the keychain item
  (`CLAUDE_BEDROCK_KEYCHAIN_SERVICE`), runs a plain `claude`
  (`CLAUDE_BEDROCK_CLAUDE`) and records its cost. The key itself never goes
  through bb's provider environment, because bb records those values in each
  thread's events. A
  machine-wide `BB_CLAUDE_CODE_EXECUTABLE` wrapper meant for bb's own Claude
  Code provider does not apply here.
- `host.ts` re-exports upstream's host entry and bridge. bb sends the
  contributed environment with each model list request, but upstream's model
  probe uses the bridge process's environment only; the bridge applies the
  request's environment first, so the picker lists the Bedrock models.
  Upstream also names models from Anthropic API ids only; for Bedrock ids
  (`us.anthropic.claude-sonnet-5-5`, `…-v1:0`) it falls back to labels like
  "Sonnet", so the bridge renames them in its model list responses
  (`src/model-names.ts`).
- `app.tsx` draws the provider icon (the Claude mark with an AWS badge, in
  color; the Claude Code on Amazon Bedrock (ACP) plugin uses the same mark in
  monochrome, so the two are easy to tell apart) and renders the plugin's
  settings sections (**AWS Bedrock**, **Usage**, **Claude Code**, and
  **Additional options**).
- **Prompt on sandbox escape.** Optional setting (off by default) under
  **Additional options** that passes
  `permissions.ask: ["Bash(dangerouslyDisableSandbox:true)"]` via SDK flag
  settings when the Claude Code sandbox is active, so Approve for me mode
  prompts you instead of letting Claude Code's auto-mode classifier approve
  unsandboxed retries. Plumbed through `vendor/provider-claude-code`
  (`src/session-params.ts`, `src/bridge/commands.ts`,
  `src/bridge/session-options.ts`, `src/bridge/bridge.ts`).
- **Code Mode.** Per-thread toggle (off by default) in the new-thread model
  picker, next to the model and reasoning level, or
  `bb thread spawn --option codeMode=true`. It turns on Claude Code's
  experimental [Code Mode](https://code.claude.com/docs/en/code-mode), where
  Claude writes JavaScript that runs several tool calls in one step. The
  bridge adds it to each model's `model/list` entry as a `sessionOptions`
  boolean; bb stores the choice with the thread and sends it on every command,
  and the bridge copies it into `providerOptions.codeMode` on
  `thread/start`, `thread/resume` and `thread/fork` (`src/code-mode.ts`,
  `host.ts`). The vendored provider then passes
  `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE` in the `env` block of the SDK flag
  settings, the only place `claude -p` / Agent SDK sessions read it (not the
  process environment). Code Mode is fixed for a session's lifetime (a Code
  Mode session resumes only with it on), so turns don't carry it and each
  thread keeps its own choice. Inside a thread the composer shows a fixed
  "Code Mode: On/Off" entry (a one-value select the bridge reports as
  `bb/session-options` state, since bb's in-thread menu can't disable a
  boolean); its hover text explains why it can't change. Once options are
  reported bb stops resending the selection, so the bridge records each
  thread's value in `<bridge dataDir>/code-mode-threads.json` and uses it on
  `thread/resume`. Works on Bedrock since Claude Code 2.1.331
  (verified with 2.1.336: calls made from Code Mode get `toolu_cc_` ids).

## Staying in sync with bb

`scripts/sync-upstream.sh <tag>` replaces `vendor/` with bb's provider at a
release tag, e.g. `scripts/sync-upstream.sh desktop-v0.49.0`, and re-applies
`patches/provider-claude-code.patch`. If parts of the patch no longer fit, it
applies the rest, leaves `.rej` files next to the affected files and exits
with code 3: port those hunks by hand, then run
`scripts/sync-upstream.sh --save-patch` and delete the `.rej` files.

After any change to `vendor/` itself, run `scripts/sync-upstream.sh
--save-patch` to rewrite the patch as `vendor/` against the pristine upstream
at `vendor/UPSTREAM`'s tag (it fetches that tag). `test/vendor-patch.test.ts`
fails when `vendor/` no longer contains the patch, and
`test/sandbox-escape.test.ts` when the sandbox-escape ask rule no longer
survives a mid-thread permission change and the restart after it (a patch
can still apply while upstream code around it has changed).

Then:

```sh
npm install
npm run typecheck
npm test        # upstream's own tests plus this plugin's
bb plugin build
```

The GitHub workflow `.github/workflows/sync-upstream.yml` does this every week
for the newest `desktop-v*` release and opens a pull request when the provider
changed; the pull request says whether the patch applied and, if not, which
files to port. Review upstream's diff before merging, in particular changes to
`server.ts` and `src/host.ts`, and keep `package.json`'s dependency ranges in
step with upstream's. Permission and security fixes should be merged promptly.

## Development

```sh
npm install
bb plugin install .   # once
bb plugin build . && bb plugin reload claude-bedrock
```

## License

MIT. `vendor/provider-claude-code` is bb's code under its MIT license
(`vendor/LICENSE`).
