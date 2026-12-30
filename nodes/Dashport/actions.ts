import { createHash } from 'node:crypto';
import { UserError, type IExecuteFunctions, type IDataObject } from 'n8n-workflow';
import { PanelError, recipient, request, uuid } from './api';
import { reference } from './continuation';
import { claim } from './replies';

import { getUsers, recipientId, roleRecipient } from './directory';
import { filePayload } from './files';
import { approved, inputVariables, listTemplates, templateTypes } from './templates';

export function isAgent(ctx: IExecuteFunctions) {
	return ctx.getNode().type.endsWith('Tool') || ctx.isToolExecution?.() === true;
}

// Keep template metadata scoped to this node execution. Multi-item workflows
// share one authenticated read. Dashport still enforces approval on each send.
export function templateReader(ctx: IExecuteFunctions) {
	let result: ReturnType<typeof listTemplates> | undefined;
	return () => (result ??= listTemplates(ctx));
}
type Templates = ReturnType<typeof templateReader>;

function eventId(ctx: IExecuteFunctions, index: number) {
	const node = ctx.getNode();
	const legacy = node.parameters?.requestId === '={{$execution.id + "_" + $itemIndex}}';
	const options = ctx.getNodeParameter('deliveryOptions', index, {}) as IDataObject;
	const custom = options?.requestId ?? (legacy ? '' : ctx.getNodeParameter('requestId', index, ''));
	if (custom !== '' && custom != null) return String(custom);
	const execution = ctx.getExecutionId();
	if (!execution || !node.id) throw new UserError('Set a request ID for this execution');
	// An agent asking the same tool twice must not duplicate a delivery.
	const run = isAgent(ctx) ? 0 : ctx.getWorkflowDataProxy(index).$runIndex;
	return createHash('sha256')
		.update(JSON.stringify([ctx.getWorkflow().id, execution, node.id, run, index]))
		.digest('hex');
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

function conversation(raw: unknown): IDataObject[] {
	const invalid = () => new UserError('Provide 1–20 messages with role user or assistant and content up to 2000 characters');
	let messages = raw;
	if (typeof messages === 'string') {
		try {
			messages = JSON.parse(messages);
		} catch {
			throw invalid();
		}
	}
	if (!Array.isArray(messages) || !messages.length || messages.length > 20) throw invalid();
	const rows = messages.map((item) => {
		if (
			!item ||
			!['user', 'assistant'].includes(item.role) ||
			typeof item.content !== 'string' ||
			!item.content.trim() ||
			Array.from(item.content).length > 2000
		) throw invalid();
		return { role: item.role, content: item.content.trim() };
	});
	if (Buffer.byteLength(JSON.stringify(rows)) > 24000) throw new UserError('Conversation exceeds 24 KB');
	return rows;
}

async function send(ctx: IExecuteFunctions, index: number, operation: string, templates: Templates) {
	const param = (key: string) => ctx.getNodeParameter(key, index);
	const template = String(param('templateId'));
	const id = eventId(ctx, index);
	if (!uuid.test(template) || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
		throw new UserError(
			'Use an approved template UUID and a stable request ID (1–64 letters, digits, underscores or hyphens)',
		);
	}
	const values = inputVariables(ctx, index);
	const includeConversation = ctx.getNodeParameter('includeConversation', index, false) === true;
	if (includeConversation && !['sendToRole', 'send', 'sendAndWait', 'approval', 'choice', 'form'].includes(operation)) {
		throw new UserError('Conversation history requires a question');
	}
	const payload: IDataObject = {
		template_id: template,
		request_id: id,
		variables: values,
	};
	if (operation === 'broadcast') {
		const ids = group(param('recipients'));
		approved(await templates(), template, operation, values);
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
	if (operation === 'sendToRole') {
		const role = param('recipientRole');
		const configured = ctx.getNode().parameters;
		if (configured?.operation !== operation || configured.recipientRole !== role) {
			throw new UserError('Choose a fixed role in the workflow editor');
		}
		if (isAgent(ctx) && configured.templateId !== template) {
			throw new UserError('Choose a fixed notification template for this AI tool');
		}
		payload.recipient = roleRecipient(role);
	} else if (param('recipientMode') === 'id') {
		const recipient_id = String(param('recipientId'));
		if (!recipientId.test(recipient_id)) throw new UserError('Select an ID returned by Get Users');
		payload.recipient = { recipient_id };
	} else {
		payload.recipient = recipient(
			param('subject'),
			(ctx.getNodeParameter('recipientOptions', index, {}) as IDataObject)?.tenant,
		);
	}
	// Keep the original generic send compatible with v1.0 platform installs.
	if (includeConversation || operation !== 'send' || isAgent(ctx) || ctx.getNode().typeVersion >= 1.1) {
		const type = operation === 'sendAndWait' ? ctx.getNodeParameter('questionType', index, 'any') : undefined;
		const target = approved(await templates(), template, operation, values, type);
		if (includeConversation) {
			if (!target.team_answer_type && !target.answer_type) throw new UserError('Choose a question template to include conversation history');
			payload.conversation = conversation(param('conversation'));
		}
		if (operation === 'file') Object.assign(payload, filePayload(ctx, index, target.answer_config?.origin));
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

export async function run(
	ctx: IExecuteFunctions,
	index: number,
	item: IDataObject,
	templates: Templates,
): Promise<IDataObject> {
	const operation = String(ctx.getNodeParameter('operation', index));
	if (operation === 'templates' || operation === 'panels') return await request(ctx, operation);
	if (operation === 'users') return await getUsers(ctx, index);
	if (operation === 'teamReply') {
		const id = ctx.getNodeParameter('deliveryId', index);
		if (typeof id !== 'string' || !uuid.test(id)) throw new UserError('Use the delivery ID from Send to Role');
		return await request(ctx, 'deliveries/' + id + '/reply');
	}
	if (Object.hasOwn(templateTypes, operation)) return await send(ctx, index, operation, templates);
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
