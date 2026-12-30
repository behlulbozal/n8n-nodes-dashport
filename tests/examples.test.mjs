import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Dashport } from '../dist/nodes/Dashport/Dashport.node.js';
import { DashportPanelApi } from '../dist/credentials/DashportPanelApi.credentials.js';
import { DashportTrigger } from '../dist/nodes/Dashport/DashportTrigger.node.js';

test('all example flows are inactive, omit credentials and select existing operations', () => {
	const description = new Dashport().description;
	for (const name of ['panel', 'send', 'wait', 'agent']) {
		const file = new URL('../examples/' + name + '.workflow.json', import.meta.url);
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
