import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Dashport } from '../dist/nodes/Dashport/Dashport.node.js';
import { DashportPanelApi } from '../dist/credentials/DashportPanelApi.credentials.js';
import { DashportTrigger } from '../dist/nodes/Dashport/DashportTrigger.node.js';

test('all example flows are inactive, omit credentials and select existing operations', () => {
	const description = new Dashport().description;
	const folder = new URL('../examples/', import.meta.url);
	const examples = readdirSync(folder).filter((name) => name.endsWith('.workflow.json'));
	const operations = new Set();
	for (const name of examples) {
		const file = new URL(name, folder);
		const wf = JSON.parse(readFileSync(file));
		assert.equal(wf.active, false);
		assert.equal(wf.settings.saveDataSuccessExecution, 'none');
		const names = new Set(wf.nodes.map((n) => n.name));
		assert.equal(names.size, wf.nodes.length);
		for (const [from, pins] of Object.entries(wf.connections)) {
			assert.ok(names.has(from));
			for (const to of Object.values(pins).flat(2)) assert.ok(names.has(to.node));
		}
		for (const node of wf.nodes) {
			assert.equal(node.credentials, undefined);
			if (!node.type.startsWith('n8n-nodes-dashport.')) continue;
			if (node.type.endsWith('Trigger')) continue;
			operations.add(node.parameters.operation);
			if (node.parameters.waitMinutes !== undefined) {
				// n8n uses this literal operation to verify signed resume requests.
				assert.equal(node.parameters.operation, 'sendAndWait');
			}
			if (node.parameters.templateId !== undefined) {
				assert.equal(node.parameters.templateId, '');
				assert.equal(node.typeVersion, description.defaultVersion);
				if (node.parameters.operation === 'broadcast') assert.deepEqual(node.parameters.recipients, []);
				else assert.equal(node.parameters.subject, '');
			}
			const props = node.type.endsWith('Tool')
				? description.usableAsTool.replacements.properties
				: description.properties;
			assert.ok(
				props.some(
					(p) =>
						p.name === 'operation' &&
						p.displayOptions.show.resource.includes(node.parameters.resource) &&
						p.options.some((o) => o.value === node.parameters.operation),
				),
				node.name,
			);
		}
	}
	for (const key of [
		'panels',
		'templates',
		'users',
		'send',
		'broadcast',
		'approval',
		'file',
		'openPage',
		'refresh',
		'sendAndWait',
		'claim',
		'confirm',
		'questions',
	])
		assert.ok(operations.has(key), key);
	for (const type of ['approval', 'choice', 'form']) {
		const wf = JSON.parse(readFileSync(new URL(type + '.workflow.json', folder)));
		const action = wf.nodes.find((n) => n.parameters.operation === 'sendAndWait');
		assert.equal(action.parameters.questionType, type);
	}
});

test('the refresh example has a named KPI backed by a protected GET in the panel workflow', () => {
	const panel = JSON.parse(readFileSync(new URL('../examples/n8n.panel.json', import.meta.url)));
	const widget = panel.views.overview.widgets.find((w) => w.id === 'open_tasks');
	assert.equal(widget.type, 'kpi');
	assert.equal(panel.operations[widget.operation].method, 'GET');
	assert.equal(panel.operations[widget.operation].auth, 'session');
	assert.equal(panel.operations[widget.operation].path, '/webhook/dashport-summary');
	assert.ok(panel.navigation.some((page) => page.view === 'overview'));
});

test('panel credential validation and local route lifecycle', async () => {
	const token = 'a'.repeat(48),
		data = { subject: 'demo', token };
	const credential = new DashportPanelApi();
	assert.equal((await credential.test({ data })).status, 'OK');
	assert.equal(
		(await credential.test({ data: { ...data, accountTokens: JSON.stringify([data]) } })).status,
		'Error',
	);
	const lifecycle = new DashportTrigger().webhookMethods.default;
	const state = {},
		params = { httpMethod: 'GET', path: 'work/items/:item' };
	const ctx = {
		getWorkflowStaticData: () => state,
		getNodeParameter: (key) => params[key],
		getNode: () => ({ name: 'Test', type: 'dashportTrigger' }),
	};
	assert.equal(await lifecycle.checkExists.call(ctx), false);
	await lifecycle.create.call(ctx);
	assert.equal(await lifecycle.checkExists.call(ctx), true);
	await lifecycle.delete.call(ctx);
	assert.equal(await lifecycle.checkExists.call(ctx), false);
	params.path = '../other';
	await assert.rejects(lifecycle.create.call(ctx), /relative webhook path/);
});
