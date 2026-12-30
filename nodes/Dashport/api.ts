import {
	NodeOperationError,
	UserError,
	type IDataObject,
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
} from 'n8n-workflow';

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export class PanelError extends UserError {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

export function recipient(subject: unknown, tenant: unknown) {
	if (
		typeof subject !== 'string' ||
		!subject.trim() ||
		subject.length > 128 ||
		(tenant != null && (typeof tenant !== 'string' || tenant.length > 128))
	) {
		throw new UserError('A verified customer subject and optional tenant are required');
	}
	return { subject: subject.trim(), tenant: tenant?.trim() || null };
}

export function variables(input: unknown) {
	let values = input;
	if (typeof input === 'string') {
		try {
			values = JSON.parse(input);
		} catch {
			values = null;
		}
	}
	if (
		!values ||
		typeof values !== 'object' ||
		Array.isArray(values) ||
		Object.keys(values).length > 5 ||
		Object.entries(values).some(
			([key, value]) =>
				!/^[a-z][a-z0-9_]{0,31}$/.test(key) ||
				typeof value !== 'string' ||
				!value ||
				Array.from(value).length > 2000,
		)
	) {
		throw new UserError('Use at most five named variables with string values of 1–2000 characters');
	}
	return values as IDataObject;
}

export async function request(
	ctx: IExecuteFunctions | ILoadOptionsFunctions,
	path: string,
	body?: IDataObject,
): Promise<IDataObject> {
	const { origin, apiKey: key } = await ctx.getCredentials('dashportApi');
	if (
		typeof origin !== 'string' ||
		!/^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/i.test(origin) ||
		typeof key !== 'string' ||
		!/^dp_push_[a-z0-9]{32,192}$/i.test(key)
	) {
		throw new UserError('Check the HTTPS platform origin and environment sender key');
	}
	let result;
	try {
		result = await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'dashportApi', {
			url: new URL(origin).origin + '/api/v1/push/' + path,
			method: body ? 'POST' : 'GET',
			headers: { Accept: 'application/json' },
			...(body && { body }),
			json: true,
			timeout: 15000,
			disableFollowRedirect: true,
			maxRedirects: 0,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		});
	} catch {
		throw new NodeOperationError(
			ctx.getNode(),
			'Dashport request failed. Check the platform connection and delivery status before retrying.',
		);
	}
	const status = result.statusCode;
	if (status !== 200 || !result.body || typeof result.body !== 'object') {
		const retry = result.body?.retry_after;
		const reasons: Record<number, string> = {
			401: 'Invalid or revoked sender key',
			403: 'Permission denied',
			404: 'Question or recipient unavailable',
			409: 'Duplicate question reply or conflicting request ID',
			422: 'Check the approved template, variables, identity and challenge',
			429: typeof retry === 'number' && Number.isInteger(retry) && retry > 0 && retry <= 86401
				? 'Rate limit exceeded. Try again in ' + retry + ' seconds with the same request ID'
				: 'Rate limit exceeded',
			503: 'Notification service unavailable',
		};
		// Sender-key errors belong to the workflow owner. A 401 to the panel would log the customer out.
		const panelStatus = [404, 409, 422, 429].includes(status) ? status : 502;
		throw new PanelError(
			panelStatus,
			'Dashport HTTP ' + status + ' — ' + (reasons[status] ?? 'Unexpected response'),
		);
	}
	return result.body;
}
