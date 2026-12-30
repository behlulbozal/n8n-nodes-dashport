import { createHmac, timingSafeEqual } from 'node:crypto';
import {
	sleep,
	NodeOperationError,
	UserError,
	type IDataObject,
	type IExecuteFunctions,
	type IWebhookFunctions,
	type IWebhookResponseData,
} from 'n8n-workflow';

function localUrl(ctx: IExecuteFunctions, event: string) {
	const url = new URL(ctx.getSignedResumeUrl({ event }));
	if (
		url.protocol !== 'https:' ||
		url.username ||
		url.password ||
		url.hash ||
		!/^\d+\/[A-Za-z0-9_-]+$/.test(url.pathname.split('/').slice(-2).join('/')) ||
		url.searchParams.size !== 2 ||
		!/^[a-f0-9]{64}$/.test(url.searchParams.get('signature') ?? '') ||
		url.searchParams.get('event') !== event
	) {
		throw new UserError(
			'Set WEBHOOK_URL to the HTTPS address of your n8n instance and enable signed resume webhooks',
		);
	}
	return url;
}

// Only the local route and the n8n signature leave this instance. The API
// stores this reference encrypted and returns it once to the claiming sender.
export function reference(ctx: IExecuteFunctions, event: string): string {
	const url = localUrl(ctx, event);
	const value = Buffer.from(url.pathname + url.search).toString('base64url');
	if (value.length > 1024) throw new UserError('The n8n webhook prefix is too long');
	return value;
}

function proof(key: string, path: string, data: IDataObject) {
	return createHmac('sha256', key)
		.update('dashport-reply-v1\n' + path + '\n' + JSON.stringify(data))
		.digest('hex');
}

export async function resume(ctx: IExecuteFunctions, ref: string, data: IDataObject) {
	const current = localUrl(ctx, String(data.request_id));
	const route = Buffer.from(ref, 'base64url').toString();
	const url = new URL(route, current.origin);
	const prefix = current.pathname.split('/').slice(0, -2).join('/') + '/';
	const suffix = url.pathname.slice(prefix.length);
	if (
		url.origin !== current.origin ||
		route !== url.pathname + url.search ||
		!url.pathname.startsWith(prefix) ||
		!/^[0-9]+\/[A-Za-z0-9_-]+$/.test(suffix) ||
		url.searchParams.size !== 2 ||
		url.searchParams.get('event') !== data.request_id ||
		!/^[a-f0-9]{64}$/.test(url.searchParams.get('signature') ?? '')
	) {
		throw new NodeOperationError(ctx.getNode(), 'Invalid Dashport continuation');
	}
	const { apiKey: key } = await ctx.getCredentials('dashportApi');
	const signature = proof(String(key), suffix, data);
	// A quick reply can arrive while n8n is committing its waiting state.
	for (let attempt = 0; attempt < 3; attempt++) {
		const response = await ctx.helpers.httpRequest({
			method: 'POST',
			url: url.toString(),
			json: true,
			body: { data, signature },
			disableFollowRedirect: true,
			maxRedirects: 0,
			timeout: 4000,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		});
		if (response.statusCode === 200 && response.body?.resumed === true) return;
		if (![404, 409].includes(response.statusCode)) break;
		await sleep(250 * (attempt + 1));
	}
	throw new NodeOperationError(ctx.getNode(), 'Could not resume the waiting execution');
}

export async function resumeWebhook(ctx: IWebhookFunctions): Promise<IWebhookResponseData> {
	const { data, signature } = ctx.getBodyData();
	const { apiKey: key } = await ctx.getCredentials('dashportApi');
	const suffix = ctx.getExecutionId() + '/' + ctx.getNode().id;
	const event = (ctx.getQueryData() as IDataObject).event;
	if (
		typeof signature !== 'string' ||
		!/^[0-9a-f]{64}$/.test(signature) ||
		!data ||
		typeof data !== 'object' ||
		Array.isArray(data) ||
		typeof event !== 'string' ||
		(data as IDataObject).request_id !== event ||
		ctx.getNodeParameter('operation') !== 'sendAndWait' ||
		!timingSafeEqual(Buffer.from(signature), Buffer.from(proof(String(key), suffix, data as IDataObject)))
	) {
		ctx.getResponseObject().status(403).json({ resumed: false });
		return { noWebhookResponse: true };
	}
	return { webhookResponse: { resumed: true }, workflowData: [[{ json: { data } }]] };
}
