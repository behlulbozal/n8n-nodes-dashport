import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { Dashport } from '../dist/nodes/Dashport/Dashport.node.js';

const { NodeHelpers } = createRequire(import.meta.url)('n8n-workflow');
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
				if (result?.statusCode) return result;
				return typeof result === 'number'
					? { statusCode: result, body: { error: 'private upstream details' } }
					: { statusCode: 200, body: result };
			},
		},
	};
	return {
		ctx,
		calls,
		responses,
		run: async () => (await node.execute.call(ctx))[0][0].json,
		picker: () => node.methods.loadOptions.approvedTemplates.call(ctx),
		users: () => node.methods.loadOptions.registeredRecipients.call(ctx),
		roles: () => node.methods.loadOptions.recipientRoles.call(ctx),
		variables: () => node.methods.loadOptions.templateVariables.call(ctx),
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

test('role picker distinguishes team and UI roles without reading or exposing user identities', async () => {
	const role = { type: 'role', key: 'admin', name: 'Admin', internal: 'ignored' };
	const ui = { ...role, type: 'ui_role' };
	const ctx = execution({}, [{ data: [role, ui] }]);
	const options = await ctx.roles();
	assert.deepEqual(ctx.calls, [{ method: 'GET', url: api + 'roles', body: undefined }]);
	assert.deepEqual(
		options.map((o) => o.value),
		['role:admin', 'ui_role:admin'],
	);
	assert.notEqual(options[0].name, options[1].name);
	assert.ok(!JSON.stringify(options).includes('ignored'));
	for (const data of [null, [null], [role, role], [{ ...role, type: 'user' }], [{ ...ui, key: '*' }]]) {
		await assert.rejects(execution({}, [{ data }]).roles, /role/);
	}
});

test('Send to Role posts one selector and returns the aggregate receipt, including an empty audience', async () => {
	for (const [type, recipientRole, recipient, status, sent] of [
		['dashport', 'role:owner', { role: 'owner' }, 'sent', 2],
		['dashportTool', 'ui_role:accounting', { ui_role: 'accounting' }, 'no_recipients', 0],
	]) {
		const params = { ...send, operation: 'sendToRole', recipientRole };
		const receipt = { id: delivery, status, sent };
		const ctx = execution(
			params,
			[templates(null), { data: receipt }],
			{ recipientRole: 'role:viewer' },
			type,
		);
		assert.deepEqual(await ctx.run(), { data: { ...receipt, request_id: send.requestId } });
		assert.deepEqual(ctx.calls, [
			{ method: 'GET', url: api + 'templates', body: undefined },
			{
				method: 'POST',
				url: api + 'send',
				body: { template_id: templateId, request_id: send.requestId, variables: send.variables, recipient },
			},
		]);
	}
});

test('role sends require one item, a fixed role and a role-compatible approved template', async () => {
	const params = { ...send, operation: 'sendToRole', recipientRole: 'role:editor' };
	const batch = execution(params, [], [{}, {}]);
	await assert.rejects(batch.run, /one input/);
	assert.equal(batch.calls.length, 0);
	for (const recipientRole of [
		'',
		'*',
		'role:all',
		'ui_role:2',
		'ui_role:' + 'a'.repeat(65),
		['role:owner'],
	]) {
		const invalid = execution({ ...params, recipientRole }, []);
		await assert.rejects(invalid.run, /role/);
		assert.equal(invalid.calls.length, 0);
	}
	for (const type of ['approval', 'form', 'file', 'refresh', 'confirm', 'choice', 'text']) {
		const invalid = execution(params, [templates(type), templates(type)]);
		assert.deepEqual(await invalid.picker(), []);
		await assert.rejects(invalid.run, /approved template/);
		assert.ok(invalid.calls.every((call) => call.method === 'GET'));
	}
});

test('AI tools cannot resolve the operation, role or role template from a model or expression', async () => {
	const params = { ...send, operation: 'sendToRole', recipientRole: 'role:admin' };
	for (const field of ['operation', 'recipientRole', 'templateId']) {
		const fixture = execution(params, [], {}, 'dashportTool');
		const raw = fixture.ctx.getNode();
		fixture.ctx.getNode = () => ({ ...raw, parameters: { ...params, [field]: '={{ $fromAI("target") }}' } });
		await assert.rejects(fixture.run, /fixed/);
		assert.equal(fixture.calls.length, 0);
	}
});

test('role configuration exposes the fixed picker and hides all individual and broadcast inputs', () => {
	const d = node.description;
	const tool = d.usableAsTool.replacements;
	const params = {
		resource: 'notification',
		operation: 'sendToRole',
		recipientRole: 'role:owner',
		templateId,
	};
	for (const properties of [d.properties, tool.properties]) {
		for (const typeVersion of d.version) {
			const values = NodeHelpers.getNodeParameters(properties, params, true, false, { typeVersion }, d);
			assert.equal(values.recipientRole, params.recipientRole);
			assert.equal(values.templateId, templateId);
			for (const key of [
				'subject',
				'recipientOptions',
				'recipientMode',
				'recipientId',
				'recipients',
				'waitMinutes',
			])
				assert.equal(values[key], undefined);
		}
		const role = properties.find((p) => p.name === 'recipientRole');
		assert.ok(role.required && role.noDataExpression);
		assert.equal(role.typeOptions.loadOptionsMethod, 'recipientRoles');
	}
	const fixed = tool.properties.find(
		(p) => p.name === 'templateId' && p.displayOptions.show.operation.includes('sendToRole'),
	);
	assert.ok(fixed.required && fixed.noDataExpression);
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
		['form', { city: 'x'.repeat(2001) }],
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

test('n8n resolves existing v1 inputs and v1.1 fields without silently dropping JSON', () => {
	const d = node.description;
	const load = (typeVersion, params) =>
		NodeHelpers.getNodeParameters(
			d.properties,
			{ resource: 'notification', ...params },
			true,
			false,
			{ typeVersion },
			d,
		);
	const variables = '{"name":"Ada"}';
	const legacy = load(1, {
		operation: 'broadcast',
		variables,
		recipients: JSON.stringify(ids),
		requestId: 'evt-1',
	});
	assert.equal(legacy.variables, variables);
	assert.equal(legacy.requestId, 'evt-1');
	assert.equal(legacy.recipients, JSON.stringify(ids));
	assert.equal(legacy.variableFields, undefined);
	const selected = load(1.1, { operation: 'broadcast', recipients: ids });
	assert.deepEqual(selected.recipients, ids);
	assert.deepEqual(selected.variableFields, {});
	assert.equal(selected.variables, undefined);
	const json = load(1.1, { operation: 'send', variableMode: 'json', variables });
	assert.equal(json.variables, variables);
	assert.equal(json.variableFields, undefined);
	const file = load(1.1, { operation: 'file', fileSource: 'binary' });
	assert.equal(file.binaryPropertyName, 'data');
	assert.equal(file.fileUrl, undefined);
	const approval = { resource: 'question', operation: 'approval' };
	assert.equal(load(1.1, approval).waitMinutes, undefined);
	const waiting = load(1.1, { ...approval, operation: 'sendAndWait', questionType: 'approval' });
	assert.equal(waiting.waitMinutes, 60);
	assert.equal(waiting.questionType, 'approval');
});

test('send a binary document through a short-lived n8n URL without copying it to the receipt', async () => {
	const binary = { id: 'n8n-stored-file', fileName: 'report.pdf', mimeType: 'application/pdf' };
	const params = {
		...send,
		operation: 'file',
		fileSource: 'binary',
		binaryPropertyName: 'document',
		fileMinutes: 25,
	};
	const fixture = execution(params, [templates('file'), sent]);
	fixture.ctx.helpers.assertBinaryData = (index, key) => {
		assert.equal(index, 0);
		assert.equal(key, 'document');
		return binary;
	};
	fixture.ctx.helpers.createBinarySignedUrl = (value, lifetime) => {
		assert.equal(value, binary);
		assert.equal(lifetime, '25m');
		return link;
	};
	const output = await fixture.run();
	const payload = fixture.calls[1].body;
	assert.equal(payload.wait_minutes, 25);
	assert.equal(payload.file_url, link);
	assert.equal(payload.wait_ref, undefined);
	assert.ok(!JSON.stringify(payload).includes(binary.id));
	assert.ok(!JSON.stringify(output).includes('signature'));
});

test('a missing binary store, signing failure, wrong origin or invalid lifetime stops before delivery', async () => {
	for (const [fileMinutes, binary, sign, expected] of [
		[0, {}, null, /lifetime/],
		[1.5, {}, null, /lifetime/],
		[1441, {}, null, /lifetime/],
		[60, { data: 'sensitive' }, null, /persistent n8n binary storage/],
		[
			60,
			{ id: 'file' },
			() => {
				throw new Error('private upstream details');
			},
			/could not sign/,
		],
		[60, { id: 'file' }, () => 'https://wrong.example.test/file?token=secret', /approved file origin/],
		[60, { id: 'file' }, () => 'http://files.example.test/file', /HTTPS/],
	]) {
		const fixture = execution({ ...send, operation: 'file', fileSource: 'binary', fileMinutes }, [
			templates('file'),
		]);
		fixture.ctx.helpers.assertBinaryData = () => binary;
		fixture.ctx.helpers.createBinarySignedUrl = sign;
		await assert.rejects(
			fixture.run,
			(e) => expected.test(e.message) && !/secret|private upstream/.test(e.message),
		);
		assert.equal(fixture.calls.length, 1);
	}
});

test('Get Users and both pickers follow validated cursors and expose only opaque IDs', async () => {
	const pages = ids.map((recipient_id, i) => ({
		data: [{ recipient_id, internal: 'ignored' }],
		next_cursor: i ? null : recipient_id,
	}));
	const users = execution({ operation: 'users', returnAll: true }, pages);
	assert.deepEqual(await users.run(), {
		data: ids.map((recipient_id) => ({ recipient_id })),
		next_cursor: null,
	});
	assert.equal(users.calls[1].url, api + 'users?limit=100&cursor=' + ids[0]);
	const picker = execution({}, pages);
	const options = await picker.users();
	assert.deepEqual(
		options.map((o) => o.value),
		ids,
	);
	assert.ok(!JSON.stringify(options).includes('ignored'));
	for (const bad of [
		pages[0],
		{ data: [{ recipient_id: 'bad' }] },
		{ ...pages[1], next_cursor: ids[1] + '&bad' },
	]) {
		const fixture = execution({ operation: 'users', returnAll: true }, [pages[0], bad]);
		await assert.rejects(fixture.run, /recipient page/);
		assert.equal(fixture.calls.length, 2);
	}
});

test('field mapping loads only the selected template and refuses missing or duplicate keys before send', async () => {
	const list = templates('approval');
	Object.assign(list.data[0], {
		variables: { order: { type: 'integer', max_length: 4 } },
		target_view: 'inbox',
	});
	list.data.push({ id: delivery, variables: { ignored: { type: 'text' } } });
	const approval = { ...send, operation: 'approval', variableMode: 'fields' };
	const params = { ...approval, variableFields: { values: [{ name: 'order', value: 23 }] } };
	const fixture = execution(params, [list, list, list, sent]);
	assert.deepEqual(
		(await fixture.variables()).map((o) => o.value),
		['order'],
	);
	assert.match((await fixture.picker())[0].name, /inbox/);
	await fixture.run();
	assert.deepEqual(fixture.calls.at(-1).body.variables, { order: '23' });
	for (const values of [
		[],
		[{ name: 'bad', value: '1' }],
		[
			{ name: 'order', value: '1' },
			{ name: 'order', value: '2' },
		],
		[{ name: 'order', value: '12345' }],
	]) {
		const failed = execution({ ...params, variableFields: { values } }, [list]);
		await assert.rejects(failed.run, /variable/);
		assert.ok(failed.calls.every((c) => c.method === 'GET'));
	}
});

test('automatic IDs isolate nodes, loop iterations and items and leave business IDs untouched', async () => {
	async function perform(id, run, extra = {}, tool = false) {
		const params = { ...send, operation: 'send', requestId: '', ...extra };
		const fixture = execution(params, [templates(null), sent, sent], [{}, {}]);
		const { ctx } = fixture;
		ctx.getNode = () => ({ id, name: 'Send', type: 'dashport', parameters: params, typeVersion: 1.1 });
		ctx.isToolExecution = () => tool;
		ctx.getWorkflow = () => ({ id: 'workflow' });
		ctx.getExecutionId = () => '100';
		ctx.getWorkflowDataProxy = () => ({ $runIndex: run });
		const [rows] = await node.execute.call(ctx);
		assert.equal(fixture.calls.filter((c) => c.method === 'GET').length, 1);
		return rows.map((row) => row.json.data.request_id);
	}
	const first = await perform('node-1', 0);
	assert.match(first[0], /^[a-f0-9]{64}$/);
	assert.deepEqual(first, await perform('node-1', 0));
	assert.equal(new Set([...first, ...(await perform('node-2', 0)), ...(await perform('node-1', 1))]).size, 6);
	assert.equal((await perform('node-1', 0, { deliveryOptions: { requestId: 'order_42' } }))[0], 'order_42');
	assert.deepEqual(await perform('agent', 0, {}, true), await perform('agent', 1, {}, true));
});

test('generic agent sends cannot select file or refresh templates even by ID', async () => {
	for (const type of ['file', 'refresh']) {
		const fixture = execution({ ...send, operation: 'send' }, [templates(type)], {}, 'dashportTool');
		await assert.rejects(fixture.run, /approved template/);
		assert.equal(fixture.calls.length, 1);
	}
});

test('role questions keep current IDs, accept Unicode text and include only explicitly enabled conversation fields', async () => {
	const team = { data: [{ id: templateId, answer_type: null, team_answer_type: 'text', variables: { name: { type: 'text', max_length: 2000 } } }] };
	const messages = [{ role: 'user', content: '  Earlier  ', private: 'ignored' }, { role: 'assistant', content: 'Latest' }];
	const params = { ...send, operation: 'sendToRole', recipientRole: 'role:owner', variables: { name: 'ğ'.repeat(2000) }, conversation: messages };
	for (const type of ['dashport', 'dashportTool']) {
		const current = execution(params, [team, sent], {}, type);
		assert.equal((await current.run()).data.id, delivery);
		assert.equal(Object.hasOwn(current.calls[1].body, 'conversation'), false);
		const withMessages = execution({ ...params, includeConversation: true, conversation: JSON.stringify(messages) }, [team, sent], {}, type);
		await withMessages.run();
		assert.deepEqual(withMessages.calls[1].body.conversation, [
			{ role: 'user', content: 'Earlier' }, { role: 'assistant', content: 'Latest' },
		]);
	}
	assert.equal((await execution(params, [team]).picker()).length, 1);
	assert.equal((await execution({ ...send, operation: 'openPage' }, [team]).picker()).length, 0);
	for (const conversation of [[], 'bad', [{ role: 'system', content: 'x' }], [{ role: 'user', content: 'x'.repeat(2001) }]]) {
		const invalid = execution({ ...params, includeConversation: true, conversation }, [team]);
		await assert.rejects(invalid.run, /messages/);
		assert.equal(invalid.calls.length, 1);
	}
	await assert.rejects(execution({ ...params, includeConversation: true }, [templates(null)]).run, /question/);
	await assert.rejects(execution({ ...params, variables: { name: 'x'.repeat(2001) } }, [team]).run, /2000/);
	await assert.rejects(execution({ ...send, operation: 'send' }, [team], {}, 'dashportTool').run, /approved/);
});

test('team reply lookup is an authenticated read by delivery UUID, with no resumption or extra sends', async () => {
	const result = { data: { delivery_id: delivery, status: 'answered', answer: 'Ok' } };
	const action = execution({ operation: 'teamReply', deliveryId: delivery }, [result]);
	assert.deepEqual(await action.run(), result);
	assert.deepEqual(action.calls, [{ method: 'GET', url: api + 'deliveries/' + delivery + '/reply', body: undefined }]);
	const invalid = execution({ operation: 'teamReply', deliveryId: '../other' }, []);
	await assert.rejects(invalid.run, /delivery ID/);
	assert.equal(invalid.calls.length, 0);
});

test('a limited send reports only a bounded retry delay and never retries automatically', async () => {
	for (const delay of [75, -5, 'private', 123456789]) {
		const limited = { statusCode: 429, body: { retry_after: delay, message: 'private upstream' } };
		const ctx = execution({ ...send, operation: 'sendToRole', recipientRole: 'role:owner' }, [templates(null), limited]);
		await assert.rejects(ctx.run, (error) => {
			assert.match(error.message, /429/);
			assert.equal(error.message.includes('75 seconds'), delay === 75);
			assert.doesNotMatch(error.message, /private|123456789|-5/);
			return true;
		});
		assert.equal(ctx.calls.length, 2);
	}
});
