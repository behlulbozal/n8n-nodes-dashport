import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Dashport } from '../dist/nodes/Dashport/Dashport.node.js';

const action = new Dashport();
const apiKey = 'dp_push_' + 'a'.repeat(64);
const templateId = '22222222-2222-4222-8222-222222222222';
const delivery = '33333333-3333-4333-8333-333333333333';
const settings = {
	operation: 'sendAndWait',
	templateId,
	variables: {},
	subject: 'Ada',
	requestId: 'order_123',
	waitMinutes: 15,
};
const url =
	'https://n8n.example.test/automation/webhook-waiting/42/wait-node?event=order_123&signature=' +
	'b'.repeat(64);

function context(params = {}, row = {}) {
	const parameters = { ...settings, ...params };
	const calls = [];
	const items = [{ json: row }];
	let ctx = {
		calls,
		getInputData: () => items,
		getNode: () => ({ type: 'dashport', name: 'Wait', id: 'wait-node', parameters, typeVersion: 1 }),
		getNodeParameter: (key) => parameters[key],
		getCredentials: async () => ({ origin: 'https://platform.example.test', apiKey }),
		getSignedResumeUrl: () => url,
		getExecutionId: () => '42',
		getQueryData: () => ({ event: settings.requestId }),
		putExecutionToWait: async (date) => {
			ctx.until = date;
		},
		continueOnFail: () => false,
		helpers: {
			httpRequestWithAuthentication: async (credential, request) => {
				calls.push(request);
				const data = request.url.endsWith('templates')
					? [{ id: templateId, answer_type: ctx.templateType ?? 'approval' }]
					: request.url.endsWith('send')
						? { status: 'sent', sent: 1, id: delivery, ...ctx.receipt }
						: {
								delivery_id: delivery,
								template_id: templateId,
								request_id: settings.requestId,
								answer_type: 'approval',
								wait_ref: ctx.ref,
							};
				return { body: { data }, statusCode: 200 };
			},
		},
	};
	return ctx;
}
const execute = async (ctx) => (await action.execute.call(ctx))[0][0].json.data;
const responder = (ref) =>
	Object.assign(
		context(
			{ operation: 'claim' },
			{
				method: 'POST',
				identity: { subject: 'Ada' },
				body: { delivery_id: delivery, answer_type: 'approval', answer: 'approve' },
			},
		),
		{ ref },
	);
const encode = (path) => Buffer.from(path).toString('base64url');

test('a signed continuation resumes exactly the sending execution with the verified reply', async () => {
	const start = context(),
		now = Date.now();
	const timeout = await execute(start);
	assert.equal(timeout.status, 'timed_out');
	assert.equal(timeout.answer, null);
	assert.deepEqual(start.getInputData()[0].json, { data: timeout });
	assert.ok(start.until.getTime() >= now + 900000);
	const { wait_ref, wait_minutes } = start.calls[1].body;
	assert.equal(wait_minutes, 15);
	assert.equal(wait_ref, encode(new URL(url).pathname + new URL(url).search));
	const reply = responder(wait_ref);
	let webhook;
	reply.helpers.httpRequest = async (request) => {
		assert.equal(request.url, url);
		assert.equal(request.disableFollowRedirect, true);
		assert.ok(!JSON.stringify(request).includes(apiKey));
		start.getBodyData = () => request.body;
		webhook = await action.webhook.call(start);
		return { statusCode: 200, body: webhook.webhookResponse };
	};
	const claimed = await execute(reply);
	assert.equal(claimed.wait_status, 'resumed');
	assert.ok(!JSON.stringify(claimed).includes(wait_ref));
	const row = webhook.workflowData[0][0].json.data;
	assert.equal(row.status, 'answered');
	assert.equal(row.answer, 'approve');
	assert.equal(row.request_id, settings.requestId);
	assert.equal(row.delivery_id, delivery);
	assert.equal(row.subject, 'Ada');
	assert.ok(!JSON.stringify(row).includes(wait_ref));
	const valid = start.getBodyData();
	for (const [id, event, body] of [
		['43', settings.requestId, valid],
		['42', 'other-event', valid],
		['42', settings.requestId, { ...valid, data: { ...valid.data, answer: 'reject' } }],
		['42', settings.requestId, { data: valid.data }],
	]) {
		start.getExecutionId = () => id;
		start.getQueryData = () => ({ event });
		start.getBodyData = () => body;
		let status;
		start.getResponseObject = () => ({
			status(value) {
				status = value;
				return { json() {} };
			},
		});
		assert.deepEqual(await action.webhook.call(start), { noWebhookResponse: true });
		assert.equal(status, 403);
	}
});

test('an expired or malformed continuation is never redirected or returned to the panel', async () => {
	for (const path of [
		'https://outside.example.test/callback',
		'//outside.example.test/callback',
		url.replace('order_123', 'other'),
		'/webhook/42/wait-node?event=order_123',
	]) {
		const ctx = responder(encode(path));
		let attempted = false;
		ctx.helpers.httpRequest = async () => {
			attempted = true;
		};
		const row = await execute(ctx);
		assert.equal(attempted, false);
		assert.equal(row.wait_status, 'resume_failed');
		assert.equal(row.answer, 'approve');
		assert.equal(row.wait_ref, undefined);
	}
	const ctx = responder(encode(new URL(url).pathname + new URL(url).search));
	ctx.helpers.httpRequest = async () => ({ statusCode: 200, body: 'Already finished' });
	assert.equal((await execute(ctx)).wait_status, 'resume_failed');
});

test('wait is bounded, never suspends for zero recipients and rejects an insecure resume URL before sending', async () => {
	const ctx = context();
	ctx.receipt = { status: 'no_recipients', sent: 0 };
	assert.equal((await execute(ctx)).status, 'no_recipients');
	assert.equal(ctx.until, undefined);
	for (const waitMinutes of [0, 1.5, 1441]) {
		const invalid = context({ waitMinutes });
		await assert.rejects(execute(invalid), /timeout/);
		assert.ok(invalid.calls.every((r) => !r.body));
	}
	const invalid = context();
	invalid.getSignedResumeUrl = () => url.replace('https:', 'http:');
	await assert.rejects(execute(invalid), /HTTPS/);
	assert.equal(invalid.calls.length, 1);
	const once = context();
	once.getNode = () => ({ type: 'dashport', name: 'wait', executeOnce: true });
	await assert.rejects(execute(once), /Execute Once/);
	assert.equal(once.calls.length, 0);
	const batch = context();
	batch.getInputData = () => [{ json: {} }, { json: {} }];
	await assert.rejects(execute(batch), /one input/);
	assert.equal(batch.calls.length, 0);
});

test('AI tool picker exposes only individual actions, fixed role notifications and supported lookups', async () => {
	const props = action.description.usableAsTool.replacements.properties;
	const values = props
		.filter((p) => p.name === 'operation')
		.flatMap((p) => p.options.map((o) => o.value))
		.sort();
	assert.deepEqual(values, [
		'approval',
		'choice',
		'form',
		'openPage',
		'panels',
		'send',
		'sendToRole',
		'teamReply',
		'templates',
	]);
	const agent = context({ operation: 'approval' });
	agent.getNode = () => ({ type: 'n8n-nodes-dashport.dashportTool', name: 'Request approval' });
	assert.equal((await execute(agent)).status, 'sent');
	assert.equal(agent.until, undefined);
});

test('approval, choice and form use signed sendAndWait or send asynchronously without suspending an agent', async () => {
	for (const operation of ['approval', 'choice', 'form']) {
		const start = context({ questionType: operation });
		start.templateType = operation;
		assert.equal((await execute(start)).status, 'timed_out');
		assert.ok(start.until);
		assert.ok(start.calls[1].body.wait_ref);
		assert.equal(start.calls[1].body.wait_minutes, 15);
		const detached = context({ operation });
		detached.templateType = operation;
		assert.equal((await execute(detached)).status, 'sent');
		assert.equal(detached.calls[1].body.wait_ref, undefined);
		assert.equal(detached.until, undefined);
		const tool = context({ questionType: operation });
		tool.isToolExecution = () => true;
		await assert.rejects(execute(tool), /AI tool/);
		assert.equal(tool.calls.length, 0);
	}
});

test('typed approvals resume only if the original node opted into waiting', async () => {
	const start = context({ questionType: 'approval' });
	await execute(start);
	const reply = responder(start.calls[1].body.wait_ref);
	reply.helpers.httpRequest = async ({ body }) => {
		start.getBodyData = () => body;
		const result = await action.webhook.call(start);
		assert.equal(result.workflowData[0][0].json.data.answer, 'approve');
		return { statusCode: 200, body: result.webhookResponse };
	};
	assert.equal((await execute(reply)).wait_status, 'resumed');
	const detached = context({ operation: 'approval' });
	detached.getBodyData = start.getBodyData;
	detached.getResponseObject = () => ({
		status(code) {
			assert.equal(code, 403);
			return { json() {} };
		},
	});
	assert.deepEqual(await action.webhook.call(detached), { noWebhookResponse: true });
});

test('a typed wait cannot silently switch to another template type', async () => {
	for (const questionType of ['choice', 'form', 'text', 'confirm', 'file', 'unknown']) {
		const ctx = context({ questionType });
		await assert.rejects(execute(ctx), /approved template|question type/);
		assert.equal(ctx.calls.length, 1);
		assert.equal(ctx.until, undefined);
	}
});
