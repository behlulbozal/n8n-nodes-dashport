import { createHash } from 'node:crypto';
import { UserError, type IExecuteFunctions, type IDataObject } from 'n8n-workflow';
import { PanelError, recipient, request, uuid, variables } from './api';
import { reference } from './continuation';
import { claim } from './replies';

const recipientId = /^[a-f0-9]{64}$/;
export const templateTypes: Record<string, (string | null)[]> = {
	approval: ['approval'],
	choice: ['choice'],
	form: ['form'],
	file: ['file'],
	refresh: ['refresh'],
	openPage: [null],
	broadcast: [null],
	sendAndWait: ['approval', 'choice', 'form', 'confirm', 'text'],
};

async function approved(ctx: IExecuteFunctions, templateId: string, operation: string) {
	const { data } = await request(ctx, 'templates');
	const template = Array.isArray(data) && data.find((row) => row.id === templateId);
	if (!template || !templateTypes[operation]?.includes(template.answer_type)) {
		throw new UserError('Choose an approved template matching this operation');
	}
	return template;
}

async function deliver(ctx: IExecuteFunctions, payload: IDataObject): Promise<IDataObject> {
	const { data } = (await request(ctx, 'send', payload)) as { data: IDataObject };
	if (typeof data?.status !== 'string' || typeof data.sent !== 'number' || data.sent < 0) {
		throw new UserError('Invalid delivery receipt. Check the request ID before retrying.');
	}
	return { ...data, request_id: payload.request_id };
}

function group(input: unknown): string[] {
	let ids = input;
	if (typeof input === 'string') {
		try {
			ids = JSON.parse(input);
		} catch {
			ids = null;
		}
	}
	if (
		!Array.isArray(ids) ||
		!ids.length ||
		ids.length > 30 ||
		ids.some((id) => typeof id !== 'string' || !recipientId.test(id)) ||
		new Set(ids).size !== ids.length
	) {
		throw new UserError('Select 1–30 distinct recipient IDs from Get Users');
	}
	return ids;
}

async function send(ctx: IExecuteFunctions, index: number, operation: string) {
	const param = (key: string) => ctx.getNodeParameter(key, index);
	const template = String(param('templateId'));
	const id = String(param('requestId'));
	if (!uuid.test(template) || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
		throw new UserError(
			'Use an approved template UUID and a stable request ID (1–64 letters, digits, underscores or hyphens)',
		);
	}
	const payload: IDataObject = {
		template_id: template,
		request_id: id,
		variables: variables(param('variables')),
	};
	if (operation === 'broadcast') {
		const ids = group(param('recipients'));
		await approved(ctx, template, operation);
		const receipts: IDataObject[] = [];
		for (const recipient_id of ids) {
			const request_id = createHash('sha256')
				.update(id + ':' + recipient_id)
				.digest('hex');
			try {
				const receipt = await deliver(ctx, { ...payload, request_id, recipient: { recipient_id } });
				receipts.push({ ...receipt, recipient_id });
			} catch (error) {
				// A transport failure may follow a successful send. Preserve the
				// deterministic request ID so retries cannot send a second copy.
				receipts.push({
					recipient_id,
					request_id,
					status: 'error',
					http_status: error instanceof PanelError ? error.status : null,
				});
			}
		}
		return {
			data: {
				request_id: id,
				receipts,
				failed: receipts.filter((row) => row.status === 'error' || row.status === 'failed').length,
			},
		};
	}
	const byId = param('recipientMode') === 'id';
	if (byId) {
		const recipient_id = String(param('recipientId'));
		if (!recipientId.test(recipient_id)) throw new UserError('Select an ID returned by Get Users');
		payload.recipient = { recipient_id };
	} else {
		payload.recipient = recipient(
			param('subject'),
			(ctx.getNodeParameter('recipientOptions', index, {}) as IDataObject)?.tenant,
		);
	}
	if (operation !== 'send') {
		const target = await approved(ctx, template, operation);
		if (operation === 'file') {
			const link = String(param('fileUrl'));
			const parts = /^https:\/\/([a-zA-Z0-9.-]+)(?::[1-9][0-9]{0,4})?(?:[/?][^\s#\\]*)?$/.exec(link);
			if (!parts || !URL.canParse(link) || Buffer.byteLength(link) > 2048) {
				throw new UserError('Use an HTTPS link without spaces or fragments');
			}
			const url = new URL(link);
			if (
				url.hostname !== parts[1].toLowerCase() ||
				url.origin !== target.answer_config?.origin ||
				url.username ||
				url.password
			) {
				throw new UserError('Use the approved file origin without credentials');
			}
			payload.file_url = link;
		}
	}
	if (operation !== 'sendAndWait') return { data: await deliver(ctx, payload) };
	const minutes = Number(param('waitMinutes'));
	if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)
		throw new UserError('Choose a timeout between 1 and 1440 minutes');
	payload.wait_minutes = minutes;
	payload.wait_ref = reference(ctx, id);
	const receipt = await deliver(ctx, payload);
	if (!receipt.sent || !['sent', 'partial'].includes(String(receipt.status))) return { data: receipt };
	await ctx.putExecutionToWait(new Date(Date.now() + minutes * 60000));
	// On a timer n8n skips the waiting node and forwards its saved input.
	// Replace the stack slot (not the upstream item) so a timeout can never
	// be mistaken for an answer supplied on the original input.
	const timeout = { data: { ...receipt, status: 'timed_out', answer: null } };
	ctx.getInputData()[0] = { json: timeout, pairedItem: { item: 0 } };
	return timeout;
}

export async function run(ctx: IExecuteFunctions, index: number, item: IDataObject): Promise<IDataObject> {
	const operation = String(ctx.getNodeParameter('operation', index));
	if (operation === 'templates' || operation === 'panels') return await request(ctx, operation);
	if (operation === 'users') {
		const cursor = String((ctx.getNodeParameter('pageOptions', index, {}) as IDataObject)?.cursor || '');
		const limit = Number(ctx.getNodeParameter('limit', index, 100));
		if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (cursor && !recipientId.test(cursor))) {
			throw new UserError('Use a limit of 1–100 and a cursor returned by Get Users');
		}
		return await request(ctx, 'users?limit=' + limit + (cursor ? '&cursor=' + cursor : ''));
	}
	if (operation === 'send' || Object.hasOwn(templateTypes, operation))
		return await send(ctx, index, operation);
	const identity = item.identity as IDataObject | undefined;
	const user = recipient(identity?.subject, identity?.tenant);
	const body = item.body as IDataObject | undefined;
	if (operation === 'questions' && item.method === 'GET') return await request(ctx, 'questions/list', user);
	if (operation === 'confirm' && item.method === 'POST') {
		if (typeof body?.challenge !== 'string' || !/^[a-z0-9]{64}$/i.test(body.challenge)) {
			throw new PanelError(422, 'A valid device challenge is required');
		}
		const data = await request(ctx, 'bindings/confirm', { ...user, challenge: body.challenge });
		if (data.status !== 'confirmed') throw new UserError('Device confirmation failed');
		return { data };
	}
	if (operation === 'claim' && item.method === 'POST') return await claim(ctx, user, body);
	throw new UserError('Connect the matching authenticated Dashport Trigger directly to this operation');
}
