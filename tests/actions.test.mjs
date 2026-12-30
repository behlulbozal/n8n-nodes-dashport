import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Dashport } from '../dist/nodes/Dashport/Dashport.node.js';

const node = new Dashport();
const origin = 'https://platform.example.test';
const api = origin + '/api/v1/push/';
const user = { subject: 'customer', tenant: 'west' };
const templateId = '11111111-1111-4111-8111-111111111111';
const delivery = '22222222-2222-4222-8222-222222222222';
const ids = ['a'.repeat(64), 'b'.repeat(64)];
const link = 'https://files.example.test/report.pdf?signature=private';
const configs = {
	approval: {},
	choice: { options: ['Mon', 'Tue'] },
	form: {
		fields: [
			{ name: 'city', label: 'City', required: true },
			{ name: 'note', label: 'Notes', required: false },
		],
	},
	file: { origin: 'https://files.example.test' },
	refresh: { widget_id: 'stock' },
};
const send = {
	templateId,
	requestId: 'order-9',
	variables: { name: 'Ada' },
	recipientMode: 'subject',
	subject: user.subject,
	recipientOptions: { tenant: user.tenant },
};
const sent = { data: { id: delivery, status: 'sent', sent: 1 } };
const templates = (type) => ({
	data: [{ id: templateId, answer_type: type, answer_config: configs[type] ?? {} }],
});

function execution(parameters, replies, item = {}, type = 'dashport') {
	const calls = [],
		responses = [];
	const ctx = {
		getNode: () => ({ name: 'Test', type, typeVersion: 1, parameters }),
		getNodeParameter: (key, index, fallback) => parameters[key] ?? fallback,
		getCurrentNodeParameter: (key) => parameters[key],
		getCredentials: async () => ({ origin, apiKey: 'dp_push_' + 'x'.repeat(64) }),
		getInputData: () => [item].flat().map((json) => ({ json })),
		continueOnFail: () => false,
		sendResponse: async (response) => responses.push(response),
		helpers: {
			async httpRequestWithAuthentication(credential, { method, url, body }) {
				const result = replies[calls.length];
				calls.push({ method, url, body });
				return typeof result === 'number'
					? { statusCode: result, body: { error: 'private upstream details' } }
					: { statusCode: 200, body: result };
			},
		},
	};
	return {
		calls,
		responses,
		run: async () => (await node.execute.call(ctx))[0][0].json,
		picker: () => node.methods.loadOptions.approvedTemplates.call(ctx),
	};
}

test('specialized sends use the approved revision and leave the form, choices and widget on Dashport', async () => {
	for (const operation of Object.keys(configs)) {
		const resource = ['file', 'refresh'].includes(operation) ? 'notification' : 'question';
		const params = { ...send, resource, operation, ...(operation === 'file' && { fileUrl: link }) };
		const list = templates(operation);
		list.data.push({ id: delivery, answer_type: null });
		const ctx = execution(params, [list, list, sent]);
		assert.deepEqual(
			(await ctx.picker()).map((row) => row.value),
			[templateId],
		);
		assert.deepEqual(await ctx.run(), { data: { ...sent.data, request_id: send.requestId } });
		assert.deepEqual(ctx.calls[1], { method: 'GET', url: api + 'templates', body: undefined });
		assert.deepEqual(ctx.calls[2], {
			method: 'POST',
			url: api + 'send',
			body: {
				template_id: templateId,
				request_id: send.requestId,
				recipient: user,
				variables: send.variables,
				...(operation === 'file' && { file_url: link }),
			},
		});
		const wrong = execution(params, [templates(null)]);
		await assert.rejects(wrong.run, /approved template/);
		assert.equal(wrong.calls.length, 1);
	}
});

test('file links must match the approved HTTPS origin without credentials or fragments', async () => {
	for (const fileUrl of [
		'http://files.example.test/a',
		link + '#part',
		'https://a@files.example.test/a',
		'https://@files.example.test/a',
		'https://files.example.test:8443/a',
		'https://files.example.test.other.test/a',
	]) {
		const ctx = execution({ ...send, operation: 'file', fileUrl }, [templates('file')]);
		await assert.rejects(ctx.run, /HTTPS|approved file origin/);
		assert.equal(ctx.calls.length, 1);
	}
});

test('panel targets and opaque user cursors pass through unchanged', async () => {
	const panel = {
		data: [{ name: 'Shop', pages: [{ id: 'home', widgets: [{ id: 'stock', title: 'Stock' }] }] }],
	};
	const panels = execution({ resource: 'panel', operation: 'panels' }, [panel]);
	assert.deepEqual(await panels.run(), panel);
	assert.equal(panels.calls[0].url, api + 'panels');
	for (const [i, recipient_id] of ids.entries()) {
		const page = { data: [{ recipient_id }], next_cursor: i ? null : recipient_id };
		const ctx = execution(
			{ resource: 'panel', operation: 'users', limit: 1, pageOptions: { cursor: ids[i - 1] } },
			[page],
		);
		assert.deepEqual(await ctx.run(), page);
		assert.equal(ctx.calls[0].url, api + 'users?limit=1' + (i ? '&cursor=' + ids[0] : ''));
	}
	for (const options of [{ limit: 101 }, { pageOptions: { cursor: ids[0] + '&limit=2' } }]) {
		const ctx = execution({ operation: 'users', ...options }, []);
		await assert.rejects(ctx.run, /cursor/);
		assert.equal(ctx.calls.length, 0);
	}
});

test('open page by recipient ID omits the subject and tenant', async () => {
	const params = { ...send, operation: 'openPage', recipientMode: 'id', recipientId: ids[0] };
	const ctx = execution(params, [templates(null), sent]);
	await ctx.run();
	assert.deepEqual(ctx.calls[1].body.recipient, { recipient_id: ids[0] });
	const invalid = execution({ ...params, recipientId: 'missing' }, []);
	await assert.rejects(invalid.run, /Get Users/);
	assert.equal(invalid.calls.length, 0);
});

test('broadcast reports individual failures and reuses request IDs when retrying in a different order', async () => {
	const params = { ...send, operation: 'broadcast' };
	const ctx = execution({ ...params, recipients: JSON.stringify(ids) }, [templates(null), 429, sent]);
	const { data } = await ctx.run();
	assert.equal(data.failed, 1);
	assert.equal(data.receipts[0].http_status, 429);
	assert.equal(data.receipts[1].status, 'sent');
	assert.deepEqual(
		ctx.calls.slice(1).map((call) => call.body.recipient.recipient_id),
		ids,
	);
	const requests = data.receipts.map((row) => row.request_id);
	assert.notEqual(requests[0], requests[1]);
	const retry = execution({ ...params, recipients: [...ids].reverse() }, [templates(null), sent, sent]);
	await retry.run();
	assert.deepEqual(
		retry.calls.slice(1).map((call) => call.body.request_id),
		requests.reverse(),
	);
});

test('broadcast requires one item, a plain notification and 1–30 distinct recipient IDs', async () => {
	const params = { ...send, operation: 'broadcast', recipients: ids };
	const multiple = execution(params, [], [{}, {}]);
	await assert.rejects(multiple.run, /one input/);
	assert.equal(multiple.calls.length, 0);
	const question = execution(params, [templates('approval')]);
	await assert.rejects(question.run, /approved template/);
	assert.equal(question.calls.length, 1);
	const oversized = Array.from({ length: 31 }, (_, index) => index.toString(16).padStart(64, '0'));
	for (const recipients of [[], [ids[0], ids[0]], oversized]) {
		const ctx = execution({ ...params, recipients }, []);
		await assert.rejects(ctx.run, /recipient IDs/);
		assert.equal(ctx.calls.length, 0);
	}
});

function reply(answer_type, answer, failure) {
	const question = { delivery_id: delivery, answer_type };
	const pending = { data: [{ ...question, answer_config: configs[answer_type] }] };
	const receipt = { data: { ...question, template_id: templateId, request_id: send.requestId } };
	const replies = ['choice', 'form'].includes(answer_type) ? [pending, receipt] : [receipt];
	const body = { ...question, answer, subject: 'forged', answer_config: { options: ['Sun'], fields: [] } };
	return execution({ resource: 'session', operation: 'claim' }, failure ? [failure] : replies, {
		method: 'POST',
		identity: user,
		body,
	});
}

test('claim validates each action locally and only sends identity and response type to Dashport', async () => {
	for (const [answer_type, answer] of [
		['approval', 'approve'],
		['approval', 'reject'],
		['approval', 'clarify'],
		['choice', 'Mon'],
		['form', { city: ' Ada ' }],
		['file', 'opened'],
		['refresh', 'refreshed'],
	]) {
		const ctx = reply(answer_type, answer);
		const { data } = await ctx.run();
		assert.deepEqual(data.answer, answer_type === 'form' ? { city: 'Ada', note: '' } : answer);
		if (['choice', 'form'].includes(answer_type)) {
			assert.deepEqual(ctx.calls[0], { method: 'POST', url: api + 'questions/list', body: user });
		}
		assert.deepEqual(ctx.calls.at(-1), {
			method: 'POST',
			url: api + 'questions/' + delivery + '/claim',
			body: { ...user, answer_type },
		});
	}
});

test('forged choices and invalid forms never consume a pending question', async () => {
	for (const [type, answer] of [
		['choice', 'Sun'],
		['form', { city: '  ' }],
		['form', { city: 'ok', admin: true }],
		['form', { city: 'x'.repeat(501) }],
		['approval', 'yes'],
		['refresh', 'opened'],
		['file', link],
	]) {
		const ctx = reply(type, answer);
		await assert.rejects(ctx.run, /approved question/);
		assert.equal(ctx.responses[0].statusCode, 422);
		assert.ok(ctx.calls.every((call) => call.url === api + 'questions/list'));
	}
});

test('missing sender permissions stop claims without exposing the upstream response to the panel', async () => {
	const ctx = reply('choice', 'Mon', 403);
	await assert.rejects(ctx.run, /Permission denied/);
	assert.equal(ctx.calls.length, 1);
	assert.equal(ctx.responses[0].statusCode, 502);
	assert.deepEqual(ctx.responses[0].body, { error: { code: 'request_rejected' } });
});

test('AI tools cannot list users, broadcast, open files or claim replies', async () => {
	for (const operation of ['users', 'broadcast', 'file', 'claim']) {
		const ctx = execution({ operation }, [], {}, 'dashportTool');
		await assert.rejects(ctx.run, /AI tool/);
		assert.equal(ctx.calls.length, 0);
	}
});
