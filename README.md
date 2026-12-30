# Dashport for n8n

Connect a [Dashport](https://dashport.org) web or mobile panel to an n8n workflow over HTTPS. Return data for a screen, receive a submitted form, or send an approval request and wait for the person to answer. The integration needs no database credentials.

**Dashport Trigger** accepts requests from a panel. **Dashport** sends notifications, processes authenticated user actions and returns responses. Add **Dashport Tool** to an AI Agent for a limited set of single-recipient actions and lookups.

## Installation

The first release targets self-hosted n8n. We tested signed waits and HTTPS requests with n8n 2.50.22. [n8n Cloud requires verification](https://docs.n8n.io/integrations/community-nodes/installation/). This repository does not imply approval or npm availability.

1. Download the package artifact from a successful [Package checks run](https://github.com/behlulbozal/n8n-nodes-dashport/actions/workflows/ci.yml) and unzip it, or build the tarball from source with Node.js 24 and `npm ci --ignore-scripts && npm run check && npm pack --ignore-scripts`.
2. As the n8n service user, run the commands below from the directory containing the tarball. In Docker, use the mounted n8n data directory. Install the same version on all workers and webhook processors.
3. Restart n8n. Once the package is published, self-hosted administrators can also install `n8n-nodes-dashport` from Settings → Community Nodes. See the [n8n installation guide](https://docs.n8n.io/integrations/community-nodes/installation/manual-install/).

```sh
mkdir -p ~/.n8n/nodes
npm install --prefix ~/.n8n/nodes --ignore-scripts ./n8n-nodes-dashport-1.0.0.tgz
```

The examples start inactive. Configure credentials before publishing. Users of the local 0.1 preview should import the new examples and reselect credentials. The former Dashport Respond node is now under **Dashport → Response** and **Dashport → Error**.

## Credentials

- **Dashport Panel Access API** identifies incoming panel users. Generate a unique random token per user, for example 32 random bytes encoded as hex. Set the stable customer subject and optional tenant. For additional users, supply a JSON array of objects containing `token`, `subject` and optionally `tenant` in the masked Additional Accounts field. The credential test checks the account configuration locally. Assign individual tokens in Dashport under Manage access → Backend tokens. Restrict Allowed Origins to the HTTPS origin of your web console.
- **Dashport Sender API** is for outgoing requests from n8n. In Dashport Notifications, create a sender key for the published environment. Set the HTTPS platform origin and the key in this credential. Keep it server-side. Never put a sender key, MCP token or shared master token in panel data, a URL or workflow JSON.

## Connect a panel

1. Import [the panel workflow](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/panel.workflow.json). Use the same Panel Access credential on all protected triggers and the same Sender credential for the three Panel Session actions.
2. Publish the workflow behind HTTPS. Forward Authorization and JSON bodies and allow CORS preflight OPTIONS. Each method and path combination must be unique. If changing the webhook prefix, change the matching paths on both sides.
3. Replace the example origin in [the sample panel](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/n8n.panel.json) with the n8n HTTPS origin. Alternatively, choose n8n in Dashport's panel login settings, then paste the Production URL for each widget or form.
4. Publish the panel and assign each user their personal token. Verify the example table. Replace the sample row with a read from your own authorized API and add a business step before the form acknowledgement. The sample does not store form submissions.

| Panel request | Workflow behavior |
| --- | --- |
| GET /webhook/dashport-me | Return the verified account identity |
| GET /webhook/dashport-items | Return a list of records |
| POST /webhook/dashport-items | Accept form fields in `$json.body` |
| POST /webhook/dashport-register | Confirm the device challenge |
| GET /webhook/dashport-questions | List pending items for this account |
| POST /webhook/dashport-questions | Validate and claim one reply |

The trigger supports GET, POST, PUT, PATCH and DELETE. Use `$json.identity` for authorization. Treat `body`, `query` and `params` as untrusted. Headers are omitted. Public mode is only suitable for intentionally public data. Apply rate limits at the proxy. Keep requests below 1 MiB, responses below 2 MiB and synchronous work within the panel timeout.

## Operations

| Dashport resource | What you can do |
| --- | --- |
| Notification | Send an approved notification or question, open its reviewed page, share a file link, request a widget refresh or broadcast |
| Question | Request approval, present a choice, collect a form or send and wait for a response |
| Panel | Get published targets and available widgets, list approved templates or get eligible recipients |
| Panel Session | Confirm a device, list pending items or claim a reply. Connect these operations directly to a protected trigger |
| Response | Return a list, first record, prebuilt data, authenticated identity or acknowledgement |
| Error | Return validation errors (422) or forbidden (403) |

End each panel branch with Response or Error. For an empty list, pass one item with `{"data":[]}` to Data From First Item. For validation, pass e.g. `{"errors":{"name":["Required"]}}`. The response operation preserves the incoming items for subsequent steps. Use a data-only panel by omitting notification operations and the `push_questions` capability.

## Notifications and replies

The Dashport API and mobile build must support interactive notifications with Firebase delivery enabled. Open the published panel on a phone and grant permission. The user needs a confirmed, active device binding. Create a template for a page the recipient can access, choose its interaction, and submit it for review. A reviewer must approve the exact revision.

In [the send workflow](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/send.workflow.json), select the template, recipient, exact named variables as strings and a stable event ID such as `order_42_v1`. Use a new ID for a new event. The default expression is unique per execution and item. To deduplicate across retries use your own event ID. A positive `data.sent` counts devices accepted by the provider. It does not confirm a user opened the notification.

| Reviewed interaction | Reply in `$json.data.answer` |
| --- | --- |
| Yes or no | `yes` or `no` |
| Text | 1–500 trimmed characters |
| Approval | `approve`, `reject` or `clarify` |
| Multiple choice | One of 2–10 reviewed options |
| Form | Object with 1–8 reviewed text fields, each up to 500 characters |
| File | `opened` after the user asks to open the approved HTTPS link. This does not verify download |
| Refresh | `refreshed` after the user refreshes the selected KPI, line or bar widget |

Normal notifications open the reviewed page. Interactive items appear in the web and mobile inbox for up to 24 hours. Dismissing a prompt sends nothing. The approved template fixes the page, fields, choices, widget or file origin. For files, supply a short-lived HTTPS URL on that origin without credentials or fragments. Use a trusted host that does not redirect to other sites. The node never uploads or downloads the file.

**Broadcast** accepts a JSON array of 1–30 distinct opaque recipient IDs and a plain notification template. Select recipients explicitly from Get Users. The list is limited to active recipients in the sender's environment, with a page size up to 100 and `next_cursor` for the next page. Get Published Targets is scoped to that same environment. Check each entry of `data.receipts` and retry with the same event ID if necessary. Platform limits still apply.

## Wait for a reply

Import [the waiting workflow](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/wait.workflow.json). Keep the panel workflow active. Both workflows must use the same n8n instance and sender credential. Set the public webhook base to HTTPS and allow n8n to reach its own signed waiting webhooks. This operation requires n8n's signed resume URL support.

1. Select an approved yes/no, text, approval, choice or form template. Send one input item per waiting execution with Execute Once off. Choose a timeout between 1 and 1440 minutes.
2. Branch on `$json.data.status`. Only `answered` contains a decision. Handle `timed_out`, `no_recipients` and delivery failures explicitly. Check the user's business authorization before acting.
3. For a non-waiting send, process the reply after **Acknowledge reply** in the panel workflow. Use `request_id` and `template_id` to identify the request. For a waiting send, `wait_status: resumed` means the original execution handles the decision. Do not process it twice. A `resume_failed` result retains the answer in the reply branch for recovery. Route that case to a monitored, idempotent step.

A reply is consumed once. Replays are rejected. Dashport keeps the encrypted prompt and a private waiting reference until claim or expiry. The answer goes directly to n8n. Keep credentials, callback URLs and sensitive replies out of logs. Waiting state is persisted by n8n. Review retention settings before handling confidential data.

## AI Agent

Import [the agent example](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/examples/agent.workflow.json), connect your chosen chat model to the AI Agent and configure the approval template and recipient in Dashport Tool. Keep the recipient and template under workflow control. The tool can send individual requests and look up approved templates or targets. It cannot broadcast, list recipients, process a claim or suspend the agent. An approval request is not an approval. Process the actual reply in the panel workflow.

## Maintainers

Run `npm ci --ignore-scripts` and `npm run check` to lint, compile, test, scan and inspect the package. Run `npm run dev` for the n8n editor. The package has no external runtime dependencies.

The [publish workflow](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/.github/workflows/publish.yml) runs only for a matching version tag such as `v1.0.0`. Configure npm trusted publishing for this repository and `publish.yml`, or use a short-lived, package-scoped GitHub Actions secret named `NPM_TOKEN` for the first publication. The workflow publishes with provenance. After publication, run `npx @n8n/scan-community-package n8n-nodes-dashport@1.0.0` and follow [n8n's verification instructions](https://docs.n8n.io/integrations/creating-nodes/deploy/submit-community-nodes/).

[MIT license](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/LICENSE)
