import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DashportTrigger } from '../dist/nodes/Dashport/DashportTrigger.node.js';
import { Dashport } from '../dist/nodes/Dashport/Dashport.node.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const panel = read('../examples/n8n.panel.json');
const workflow = read('../examples/panel.workflow.json');
const token = 't'.repeat(48);
const credentials = { token, subject: 'user-1', tenant: 'acme' };
const identity = { subject: 'user-1', tenant: 'acme', permissions: {} };
const delivery = '11111111-1111-4111-8111-111111111111';
const template = '22222222-2222-4222-8222-222222222222';
const question = { delivery_id: delivery, answer_type: 'confirm', answer: 'no' };
const trigger = new DashportTrigger();
const respond = new Dashport();
const action = new Dashport();

async function receive({ method = 'GET', body, headers = {}, auth = 'bearer', users = credentials } = {}) {
	const response = {
		setHeader() {},
		status(code) {
			this.code = code;
			return this;
		},
		json(value) {
			this.body = value;
		},
	};
	const output = await trigger.webhook.call({
		getRequestObject: () => ({
			method,
			body,
			headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...headers },
		}),
		getResponseObject: () => response,
		getCredentials: async () => users,
		getNodeParameter: (key) => (key === 'authentication' ? auth : {}),
		getQueryData: () => ({ page: '2' }),
		getParamsData: () => ({}),
	});
	return { response, item: output.workflowData?.[0][0].json };
}

function execution(parameters, rows, result = {}) {
	const calls = [],
		responses = [];
	const ctx = {
		calls,
		responses,
		getCurrentNodeParameter: (key) => parameters[key],
		getNodeParameter: (key, index) =>
			typeof parameters[key] === 'function' ? parameters[key](index) : parameters[key],
		getNode: () => ({ name: 'Test', type: 'dashport', typeVersion: 1, parameters }),
		getInputData: () => rows.map((json) => ({ json })),
		getCredentials: async () => ({
			origin: 'https://platform.example.test/',
			apiKey: 'dp_push_' + 'x'.repeat(64),
		}),
		continueOnFail: () => false,
		sendResponse: async (response) => responses.push(response),
		helpers: {
			httpRequestWithAuthentication: async (credential, request) => {
				assert.equal(credential, 'dashportApi');
				calls.push(request);
				return { statusCode: 200, body: { data: [] }, ...result };
			},
		},
	};
	return ctx;
}

test('each operation in the signed-panel example matches an authenticated workflow entry and response', async () => {
	const triggers = workflow.nodes.filter((n) => n.type.endsWith('.dashportTrigger'));
	for (const [name, op] of Object.entries(panel.operations)) {
		const start = triggers.find(
			(n) => '/webhook/' + n.parameters.path === op.path && n.parameters.httpMethod === op.method,
		);
		assert.equal(start?.parameters.authentication, 'bearer', name);
		const { item } = await receive({ method: op.method, body: name === 'answer' ? question : {} });
		assert.deepEqual(item.identity, identity);
		if (name === 'answer') assert.deepEqual(item.body, question);
		let node = start;
		while (workflow.connections[node.name]) {
			const next = workflow.connections[node.name].main[0][0].node;
			node = workflow.nodes.find((n) => n.name === next);
		}
		assert.equal(node.type, 'n8n-nodes-dashport.dashport');
		assert.equal(node.parameters.resource, 'success');
	}
});

test('rejects missing access, foreign origins, wrong body type and unsafe token configuration before workflow execution', async () => {
	for (const [params, status] of [
		[{ headers: { authorization: '' } }, 401],
		[{ headers: { origin: 'https://other.example.test' } }, 403],
		[{ method: 'POST', headers: { 'content-type': 'text/plain' } }, 415],
		[{ method: 'POST', body: ['invalid'] }, 400],
		[{ body: { message: 'a'.repeat(1048576) } }, 413],
		[{ users: { ...credentials, token: 'dp_push_' + token } }, 503],
		[{ users: { ...credentials, accountTokens: JSON.stringify([credentials]) } }, 503],
	]) {
		const { response, item } = await receive(params);
		assert.equal(response.code, status);
		assert.equal(item, undefined);
		assert.ok(!JSON.stringify(response.body).includes(token));
	}
});

test('takes identity only from the matched credential, drops headers, and isolates public requests', async () => {
	const alt = 'z'.repeat(64);
	const { item } = await receive({
		method: 'POST',
		headers: { authorization: 'Bearer ' + alt, cookie: 'private-cookie' },
		users: { ...credentials, accountTokens: JSON.stringify([{ token: alt, subject: 'user-2' }]) },
		body: { identity, subject: 'rogue' },
	});
	assert.deepEqual(item.identity, { subject: 'user-2', tenant: null, permissions: {} });
	assert.deepEqual(item.query, { page: '2' });
	assert.ok(!JSON.stringify(item).includes(alt));
	assert.ok(!JSON.stringify(item).includes('private-cookie'));
	const anonymous = await receive({ auth: 'public', body: { identity } });
	assert.equal(anonymous.item.identity, null);
	const ctx = execution({ operation: 'questions' }, [anonymous.item]);
	await assert.rejects(action.execute.call(ctx), /verified customer/);
	assert.equal(ctx.calls.length, 0);
});

test('confirms a challenge with trusted identity and fetches the inbox even when empty', async () => {
	const challenge = 'c'.repeat(64);
	const ctx = execution(
		{ operation: 'confirm' },
		[{ method: 'POST', identity, body: { challenge, subject: 'other' } }],
		{ body: { status: 'confirmed' } },
	);
	const [[result]] = await action.execute.call(ctx);
	assert.deepEqual(result.json, { data: { status: 'confirmed' } });
	assert.deepEqual(ctx.calls[0].body, { subject: 'user-1', tenant: 'acme', challenge });
	const inbox = execution({ operation: 'questions' }, [{ method: 'GET', identity }]);
	const [[list]] = await action.execute.call(inbox);
	assert.deepEqual(list.json, { data: [] });
	assert.equal(inbox.calls[0].url, 'https://platform.example.test/api/v1/push/questions/list');
});

test('claims each reply without sending the answer to Dashport and correlates it using the server receipt', async () => {
	for (const body of [question, { ...question, answer_type: 'text', answer: '  Merhaba  ' }]) {
		const receipt = {
			delivery_id: delivery,
			template_id: template,
			answer_type: body.answer_type,
			request_id: 'event-123',
		};
		const ctx = execution(
			{ operation: 'claim' },
			[{ method: 'POST', identity, body: { ...body, request_id: 'forged' } }],
			{ body: { data: receipt } },
		);
		const [[item]] = await action.execute.call(ctx);
		assert.deepEqual(ctx.calls[0].body, { subject: 'user-1', tenant: 'acme', answer_type: body.answer_type });
		assert.equal(
			ctx.calls[0].url,
			'https://platform.example.test/api/v1/push/questions/' + delivery + '/claim',
		);
		assert.deepEqual(item.json.data, {
			...receipt,
			answer: body.answer.trim(),
			subject: 'user-1',
			tenant: 'acme',
		});
	}
});

test('invalid and repeated replies stop downstream execution without leaking credentials or upstream errors', async () => {
	for (const body of [
		{ ...question, answer: 'maybe' },
		{ ...question, answer_type: 'text', answer: ' ' },
		{ ...question, answer_type: 'text', answer: 'a'.repeat(2001) },
		{ ...question, delivery_id: '../invalid' },
	]) {
		const ctx = execution({ operation: 'claim' }, [{ method: 'POST', identity, body }]);
		await assert.rejects(action.execute.call(ctx), /Expected a delivery/);
		assert.equal(ctx.calls.length, 0);
		assert.equal(ctx.responses[0].statusCode, 422);
	}
	for (const [code, expected] of [
		[409, 409],
		[401, 502],
		[302, 502],
	]) {
		const ctx = execution({ operation: 'claim' }, [{ method: 'POST', identity, body: question }], {
			statusCode: code,
			body: { secret: token },
		});
		await assert.rejects(
			action.execute.call(ctx),
			(error) => error.message.includes('HTTP ' + code) && !error.message.includes(token),
		);
		assert.equal(ctx.responses[0].statusCode, expected);
		assert.ok(!JSON.stringify(ctx.responses).includes(token));
	}
});

test('template picker fetches approved revisions and sends separate, stable requests per input', async () => {
	const ctx = execution(
		{
			operation: 'send',
			templateId: template,
			requestId: (i) => 'order-' + i,
			subject: 'user-1',
			tenant: '',
			variables: '{"name":"Ada"}',
		},
		[{}, {}],
		{ body: { data: { status: 'no_recipients', sent: 0 } } },
	);
	const [results] = await action.execute.call(ctx);
	assert.equal(ctx.calls.length, 2);
	assert.deepEqual(results[1].pairedItem, { item: 1 });
	assert.equal(results[0].json.data.status, 'no_recipients');
	assert.equal(results[1].json.data.request_id, 'order-1');
	assert.equal(ctx.calls[0].disableFollowRedirect, true);
	assert.equal(ctx.calls[0].maxRedirects, 0);
	assert.deepEqual(ctx.calls[1].body, {
		template_id: template,
		recipient: { subject: 'user-1', tenant: null },
		request_id: 'order-1',
		variables: { name: 'Ada' },
	});
	const listing = execution({}, [], {
		body: {
			data: [
				{
					id: template,
					name: 'order',
					revision: 2,
					title: 'Ready',
					body: 'Order ready',
					answer_type: 'confirm',
				},
			],
		},
	});
	const options = await action.methods.loadOptions.approvedTemplates.call(listing);
	assert.equal(options[0].value, template);
	assert.equal(listing.calls[0].method, 'GET');
	assert.equal(listing.calls[0].url, 'https://platform.example.test/api/v1/push/templates');
});

test('refuses insecure platform destinations and malformed variables before making requests', async () => {
	const ctx = execution({ operation: 'templates' }, [{}]);
	ctx.getCredentials = async () => ({ origin: 'http://unsafe.invalid', apiKey: 'dp_push_' + 'x'.repeat(64) });
	await assert.rejects(action.execute.call(ctx), /HTTPS/);
	assert.equal(ctx.calls.length, 0);
	const send = execution(
		{ operation: 'send', requestId: '123', templateId: template, subject: 'a', variables: { name: 123 } },
		[{}],
	);
	await assert.rejects(action.execute.call(send), /five named/);
	assert.equal(send.calls.length, 0);
});

test('The Response resource sends one JSON response for all rows and keeps the workflow items', async () => {
	const rows = [{ name: 'a' }, { name: 'b' }];
	for (const [mode, input, status, expected] of [
		['list', rows, 200, { data: rows }],
		['record', rows, 200, { data: rows[0] }],
		['identity', [{ identity }], 200, { data: identity }],
		['data', [{ data: [] }], 200, { data: [] }],
		['ack', [question], 200, { data: { ok: true } }],
		['validation', [{ errors: { name: ['Required'] } }], 422, { errors: { name: ['Required'] } }],
		['forbidden', rows, 403, { error: { code: 'forbidden' } }],
	]) {
		const ctx = execution({ operation: mode }, input);
		assert.deepEqual(await respond.execute.call(ctx), [ctx.getInputData()]);
		assert.equal(ctx.responses.length, 1);
		assert.equal(ctx.responses[0].statusCode, status);
		assert.deepEqual(ctx.responses[0].body, expected);
	}
});
