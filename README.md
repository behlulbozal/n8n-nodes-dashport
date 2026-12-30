# Dashport for n8n

[Türkçe kurulum](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/KURULUM.md) · [Importable workflows](https://github.com/behlulbozal/n8n-nodes-dashport/tree/main/examples)

Connect a [Dashport](https://dashport.org) web or mobile panel to an n8n workflow over HTTPS. Return data for a screen, receive a submitted form, or send an approval request and wait for the person to answer. The integration needs no database credentials.

**Dashport Trigger** accepts requests from a panel. **Dashport** sends notifications, processes authenticated user actions and returns responses. Add **Dashport Tool** to an AI Agent for individual requests, notifications to a preset role and approved lookups.

[Release history and upgrade steps](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/CHANGELOG.md) · [Machine-readable changes](https://raw.githubusercontent.com/behlulbozal/n8n-nodes-dashport/main/releases.json)

For an upgrade, pass the installed package version to Dashport MCP `get_n8n_nodes` as `{"since_version":"1.2.1"}`. Keep the workflow node `typeVersion` separate from the npm package version.

## Installation

This package targets self-hosted n8n. We tested the example workflows, signed downloads and signed waits with n8n 2.50.22. [n8n Cloud requires verification](https://docs.n8n.io/integrations/community-nodes/installation/). Find the released package on [npm](https://www.npmjs.com/package/n8n-nodes-dashport).

1. Download the package artifact from a successful [Package checks run](https://github.com/behlulbozal/n8n-nodes-dashport/actions/workflows/ci.yml) and unzip it, or build the tarball from source with Node.js 24 and `npm ci --ignore-scripts && npm run check && npm pack --ignore-scripts`.
2. For a fresh nodes directory, run the commands below as the n8n service user from the directory containing the tarball. In Docker, use the mounted n8n data directory. Install the same version on all workers and webhook processors.
3. Restart n8n. Self-hosted administrators can also install `n8n-nodes-dashport` from Settings → Community Nodes. See the [n8n installation guide](https://docs.n8n.io/integrations/community-nodes/installation/manual-install/).

```sh
mkdir -p ~/.n8n/nodes
npm install --prefix ~/.n8n/nodes --ignore-scripts --omit=peer ./n8n-nodes-dashport-1.3.0.tgz
```

The tested n8n host supplies `n8n-workflow`. Use `--omit=peer` to avoid installing a separate copy. This option applies to the entire nodes directory. Preserve any peer dependencies required by other packages when upgrading a shared installation.

The examples start inactive. Configure credentials before publishing. Existing v1 nodes keep their JSON inputs. Use node version 1.1 for field mapping and recipient pickers. Users of the local 0.1 preview should import the new examples and reselect credentials. The former Dashport Respond node is now under **Dashport → Response** and **Dashport → Error**.

## Credentials

- **Dashport Panel Access API** identifies incoming panel users. Generate a unique random token per user, for example 32 random bytes encoded as hex. Set the stable customer subject and optional tenant. For additional users, supply a JSON array of objects containing `token`, `subject` and optionally `tenant` in the masked Additional Accounts field. The credential test checks the account configuration locally. Assign individual tokens in Dashport under Manage access → Backend tokens. Restrict Allowed Origins to the HTTPS origin of your web console.
- **Dashport Sender API** is for outgoing requests from n8n. In Dashport Notifications, create a sender key for the published environment. Set the HTTPS platform origin and the key in this credential. Keep it server-side. Never put a sender key, MCP token or shared master token in panel data, a URL or workflow JSON.

## Connect a panel

1. Import [the panel workflow](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/panel.workflow.json). Use the same Panel Access credential on all protected triggers and the same Sender credential for the three Panel Session actions.
2. Publish the workflow behind HTTPS. Forward Authorization and JSON bodies and allow CORS preflight OPTIONS. Each method and path combination must be unique. If changing the webhook prefix, change the matching paths on both sides.
3. Replace the example origin in [the sample panel](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/n8n.panel.json) with the n8n HTTPS origin. Alternatively, choose n8n in Dashport's panel login settings, then paste the Production URL for each widget or form.
4. Publish the panel and assign each user their personal token. Verify the task table and the Open tasks KPI on the Overview page. Replace the static examples with reads from your own authorized API and add a business step before the form acknowledgement. The sample does not store form submissions.

| Panel request | Workflow behavior |
| --- | --- |
| GET /webhook/dashport-me | Return the verified account identity |
| GET /webhook/dashport-items | Return a list of records |
| GET /webhook/dashport-summary | Return the Open tasks KPI as `{"data":{"open_tasks":1}}` |
| POST /webhook/dashport-items | Accept form fields in `$json.body` |
| POST /webhook/dashport-register | Confirm the device challenge |
| GET /webhook/dashport-questions | List pending items for this account |
| POST /webhook/dashport-questions | Validate and claim one reply |

The trigger supports GET, POST, PUT, PATCH and DELETE. Use `$json.identity` for authorization. Treat `body`, `query` and `params` as untrusted. Headers are omitted. Public mode is only suitable for intentionally public data. Apply rate limits at the proxy. Keep requests below 1 MiB, responses below 2 MiB and synchronous work within the panel timeout.

## Operations

| Dashport resource | What you can do |
| --- | --- |
| Notification | Notify a team or UI role, send an individual notification or question, open its reviewed page, share a file, request a widget refresh or broadcast to selected users |
| Question | Request approval, present a choice, collect a form or send and wait for a response |
| Panel | Get panels and widgets, list approved templates or get eligible recipients |
| Panel Session | Confirm a device, list pending items or claim a reply. Connect these operations directly to a protected trigger |
| Response | Return a list, first record, prebuilt data, authenticated identity or acknowledgement |
| Error | Return validation errors (422) or forbidden (403) |

End each panel branch with Response or Error. For an empty list, pass one item with `{"data":[]}` to Data From First Item. For validation, pass e.g. `{"errors":{"name":["Required"]}}`. The response operation preserves the incoming items for subsequent steps. Use a data-only panel by omitting notification operations and the `push_questions` capability.

## Notifications and replies

For plain notifications, sign in to Dashport and allow notifications on your phone. By default, this registers the phone for accessible published panels in your Dashport list. You can mute each panel in Notifications. Team questions use the Dashport account. Customer workflows use a verified customer session. Choose a template for an accessible page and check that its exact revision is approved. The platform can approve valid templates automatically.

### Choose a template and recipients

1. Run [Directory](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/directory.workflow.json) to inspect the panel, allowed targets and approved templates. Each sender key is scoped to one environment. **Get Panels and Widgets** lists the published panel for that key. **Get Users** returns opaque IDs for eligible recipients. An account address supports plain notifications. Questions require a confirmed customer address. Choose **Return All** for automatic pagination or **Limit** and **Cursor** to read one page of up to 100 IDs.
2. In [Send](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/send.workflow.json), select a reviewed revision and a customer subject with optional tenant, or choose a recipient ID. The editor shows the first 500 eligible IDs. An expression can reference another ID from Get Users. Use **Add Variable** to select a template field and map its value, or select **Using JSON** for an object of string values.
3. A positive `data.sent` counts devices accepted by the provider. Check `data.status` before proceeding. **Delivery Options → Request ID** accepts a stable event ID such as `order_42_v1`. Automatic IDs now include the workflow, execution, node, loop run and item. A repeated call to the same AI tool for the same input in an execution reuses the ID. Always correlate replies with the returned `request_id`. Reusing an ID with a different payload or waiting execution can return HTTP 409.

| Reviewed interaction | Reply in `$json.data.answer` |
| --- | --- |
| Yes or no | `yes` or `no` |
| Text | 1–2,000 trimmed characters |
| Approval | `approve`, `reject` or `clarify` |
| Multiple choice | One of 2–10 reviewed options |
| Form | Object with 1–8 reviewed text fields, each up to 2,000 characters |
| File | `opened` after the user asks to open the approved HTTPS link. This does not verify download |
| Refresh | `refreshed` after the user refreshes the selected KPI, line or bar widget |

Interactive items appear in the web and mobile inbox for up to 24 hours. Dismissing a prompt sends nothing. The approved template fixes the page, fields, choices, widget or file origin.

- [Open Page](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/open-page.workflow.json) uses a plain notification. Tapping it opens the reviewed page.
- [Refresh Widget](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/refresh.workflow.json) requests a refresh after the user's confirmation. For the sample panel, choose page `overview` and widget `open_tasks`.
- [Broadcast](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/broadcast.workflow.json) sends a plain notification to 1–30 explicitly selected recipients. Pick them in the editor or supply an array of eligible IDs by expression. The example checks individual `data.receipts`, including partial and missing deliveries. Platform rate limits apply.

### Send to Role

Choose **Notification → Send to Role** on Dashport or Dashport Tool. Select an approved plain notification (1.2.0+) or team question (1.3.0+) and a **Role Name or ID**. Choose a team role such as **Owner**, or a custom UI role such as **Accounting**. The picker uses `GET /api/v1/push/roles` with the environment sender key. The Dashport server must support role delivery.

For example, these node parameters target the team owner. Replace the example template UUID with an approved revision and supply any required variables.

```json
{
  "resource": "notification",
  "operation": "sendToRole",
  "recipientRole": "role:owner",
  "templateId": "11111111-1111-4111-8111-111111111111"
}
```

The workflow stores one selector, such as `role:owner` or `ui_role:accounting`. Each event makes a single send request. Dashport resolves current membership and eligible devices. After switching phones, sign in to Dashport and allow notifications. The new phone registers automatically. The n8n workflow stays the same.

Use one input item per event and at most 30 eligible devices. Check the aggregate `data.status` and `data.sent`. A `no_recipients` receipt means no eligible device matched. Check role membership, the installed panel and the phone’s notification settings. You can skip **Get Users** for this operation. Customer questions, waits, file links and widget refreshes require individual recipients.

### Team questions and optional conversation

In **Notifications and questions**, create a template with a team response type. Choose text, yes/no, approval, choice or form. When using the API, set `team_answer_type` and leave the customer workflow field `answer_type` unset. Plain notifications just open the target panel.

In `n8n-nodes-dashport` 1.3.0 or later, use **Notification → Send to Role** with a role and an approved team question. A text variable or text answer can contain up to 2,000 characters. A template can set a smaller limit. The rendered question body allows 2,400 characters, with up to 500 shown in the notification preview.

To include earlier messages, enable **Include Conversation** and set **Conversation** to a list in chronological order. The API field is `conversation`. For example

```json
[
  {"role":"user","content":"Can you install it tomorrow?"},
  {"role":"assistant","content":"I will ask the team."}
]
```

History is optional. Use at most 20 messages with up to 2,000 characters per message and 24,000 JSON bytes in total. Include only information suitable for the entire role. The recipient can expand **Conversation history** above the answer field. The phone notification preview omits the history.

Tapping the notification opens that question. Choose **Later** to leave it in **Pending questions** on the home screen and in the panel. The first reply closes the question for the team. Owners and admins can view **Team replies** in the panel notification settings.

Use **Question → Get Team Reply** with the original send result’s `data.id` and the same sender key. If `data.status` is `pending`, check again later. Only use `data.answer` when the status is `answered`. Replies are available for 24 hours from the send time. After expiry the API returns `expired` or 404 once purged. The send step returns immediately. Reading a reply does not resume an earlier workflow run.

### Send File

[Send File](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/file.workflow.json) creates a small text document. Replace its first two processing steps with a PDF generator or another source of n8n binary data.

- **Input Binary File** shares a signed download from n8n. Select the incoming binary field (default `data`) and a lifetime of 1–1440 minutes. Approve the public n8n HTTPS origin in the file template. Use persistent n8n binary storage, keep the file for the full lifetime and make the signed download route reachable. The file stays in n8n. The pending item expires with the configured lifetime.
- **HTTPS URL** accepts an existing, short-lived link on the approved origin without credentials or fragments. Use a trusted host that does not redirect to other sites.

Anyone holding a signed URL can download the file until the link expires or the file is removed. Avoid logging these URLs. Opening the file does not revoke a link. Creating a fresh signature changes the payload, so check the prior delivery before retrying.

## Wait for a customer workflow reply

Import [the waiting workflow](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/wait.workflow.json). Keep the panel workflow active. Both workflows must use the same n8n instance and sender credential. Set the public webhook base to HTTPS and allow n8n to reach its own signed waiting webhooks. This operation requires n8n's signed resume URL support.

1. Choose **Question → Send and Wait for Response**, then set **Question Type** and select a matching approved template. Use [Approval](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/approval.workflow.json) for separate approve, reject, clarify and no-decision branches. The [Choice](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/choice.workflow.json) and [Form](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/form.workflow.json) examples also wait for verified answers. Send one input item per waiting execution with Execute Once off. Choose a timeout between 1 and 1440 minutes.
2. Branch on `$json.data.status`. Only `answered` contains a decision. Handle `timed_out`, `no_recipients` and delivery failures explicitly. Check the user's business authorization before acting.
3. For an asynchronous request use **Send Approval Request**, **Send Multiple Choice** or **Request Form Input**. Process the reply after **Acknowledge reply** in the panel workflow. Use `request_id` and `template_id` to identify the request. For a waiting send, `wait_status: resumed` means the original execution handles the decision. Do not process it twice. A `resume_failed` result retains the answer in the reply branch for recovery. Route that case to a monitored, idempotent step.

A reply is consumed once. Replays are rejected. Dashport keeps the encrypted prompt and a private waiting reference until claim or expiry. The answer goes directly to n8n. Keep credentials, callback URLs and sensitive replies out of logs. Waiting state is persisted by n8n. Review retention settings before handling confidential data.

## AI Agent

Import [the agent example](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/agent.workflow.json), connect your chosen chat model to the AI Agent and configure the approval template and recipient in Dashport Tool. Process the actual approval reply in the panel workflow. For **Send to Role**, the workflow editor must fix the operation, role and template. Expressions and model-selected values are rejected in those fields. The tool can look up approved templates or targets. Broadcast, recipient lists, claims and waiting executions remain unavailable to the agent.

## Maintainers

Run `npm ci --ignore-scripts` and `npm run check` to lint, compile, test, scan and inspect the package. Run `npm run dev` for the n8n editor. The package has no external runtime dependencies.

The [publish workflow](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/.github/workflows/publish.yml) runs only for a matching version tag such as `v1.3.0`. npm trusts this repository’s `publish.yml` workflow. Release 1.3.0 and later use GitHub Actions to publish with provenance. After publication, run `npx @n8n/scan-community-package n8n-nodes-dashport@1.3.0` and follow [n8n's verification instructions](https://docs.n8n.io/integrations/creating-nodes/deploy/submit-community-nodes/).

[MIT license](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/LICENSE)
