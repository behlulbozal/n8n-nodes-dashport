# Dashport for n8n · Release history

[Machine-readable changes](./releases.json) · [Türkçe kurulum](./KURULUM.md) · [npm](https://www.npmjs.com/package/n8n-nodes-dashport)

The versions below identify the **n8n-nodes-dashport package**. In workflow JSON, Dashport and Dashport Tool still use `typeVersion: 1.1`, and Dashport Trigger uses `typeVersion: 1`. Leave existing v1 JSON inputs in place when updating the package.

### For an assistant upgrading a workflow

1. Read the installed package version from the host. Check every worker and webhook processor as well as the editor.
2. Call Dashport MCP `get_n8n_nodes` with `{"since_version":"1.2.1"}`, substituting the installed package version. The result lists changes after that version in upgrade order. Add `"node":"dashport"` or `"node":"dashportTool"` to inspect available parameters. Without MCP, filter [releases.json](./releases.json) by numeric version.
3. Review `breaking`, `operations`, `parameters` and `upgrade` before changing an inactive copy. Verify credentials, IDs and recipient scope. Test the answer, timeout and error branches using authorized test data.

## 1.3.0 · 2026-12-30

[Source changes since 1.2.1](https://github.com/behlulbozal/n8n-nodes-dashport/compare/v1.2.1...v1.3.0)

- **Notification → Send to Role** now accepts approved team questions. Supported replies include text, confirmation, choice, approval and form. Plain notifications still work. The first answer closes the question for the team.
- **Question → Get Team Reply** (`teamReply`) requires `deliveryId` from the original send result’s `data.id` and the same sender key. For an immediately preceding send use `={{ $json.data.id }}`. Preserve the original ID through subsequent steps. While `data.status` is `pending`, wait before checking again. Use `data.answer` only for `answered`. The lookup window ends 24 hours after sending. Team sends do not automatically suspend or resume an execution.
- **Include Conversation** defaults to off. Enable `includeConversation` on a question and set `conversation` to 1–20 chronological messages with `role` (`user` or `assistant`) and `content`. Each message may contain up to 2,000 characters, within 24,000 JSON bytes total. Share only content that every recipient can see.
- Text variables increased from 40 to 2,000 characters. Check the template’s own `max_length`. The complete question body allows 2,400 characters. Text replies and individual form answers increased from 500 to 2,000.
- HTTP 429 errors show the retry delay if the platform provides it. Retry the same event with the same request ID.

**Upgrade** Keep existing plain sends. To collect a reply, select a team question template, store the delivery ID and add the lookup step. [Configuration examples](./README.md#send-to-role).

## 1.2.1 · 2026-12-30

[Source changes since 1.2.0](https://github.com/behlulbozal/n8n-nodes-dashport/compare/175c2c2...v1.2.1)

Published through GitHub Actions with npm provenance. The node code, credentials and parameters stayed the same. No workflow edits are needed.

## 1.2.0 · 2026-12-30

[Source changes since 1.1.0](https://github.com/behlulbozal/n8n-nodes-dashport/compare/34544c8...175c2c2)

**Notification → Send to Role** (`sendToRole`) sends a plain notification to a fixed team or UI role on Dashport and Dashport Tool. Dashport resolves active devices at send time.

**Upgrade** For role delivery, set `recipientRole` to a fixed selector such as `role:owner` or `ui_role:accounting` and select an approved `templateId`. Keep the role and template fixed in the AI tool. Send once per event and check `data.status` and `data.sent`. Direct recipient sends still work.

## 1.1.0 · 2026-12-30

First stable npm release. Includes registered recipient selection, template field mapping, typed waits, signed binary downloads and authenticated replies. For older local previews, import the examples and reselect credentials. The local 1.0.0 source release predates the stable npm history.
