import {
	UserError,
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
	type IDataObject,
} from 'n8n-workflow';
import { request } from './api';

export const recipientId = /^[a-f0-9]{64}$/;
type Reader = IExecuteFunctions | ILoadOptionsFunctions;

async function page(ctx: Reader, limit: number, cursor: string) {
	if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (cursor && !recipientId.test(cursor))) {
		throw new UserError('Use a limit of 1–100 and a cursor returned by Get Users');
	}
	const result = await request(ctx, 'users?limit=' + limit + (cursor ? '&cursor=' + cursor : ''));
	const { data, next_cursor } = result;
	if (
		!Array.isArray(data) ||
		data.length > limit ||
		data.some((row) => typeof row?.recipient_id !== 'string' || !recipientId.test(row.recipient_id)) ||
		(next_cursor != null &&
			(typeof next_cursor !== 'string' ||
				!recipientId.test(next_cursor) ||
				next_cursor <= cursor ||
				next_cursor !== data.at(-1)?.recipient_id))
	)
		throw new UserError('Invalid recipient page or cursor from Dashport');
	return {
		data: data.map((row) => ({ recipient_id: String(row.recipient_id) })),
		next_cursor: next_cursor ?? null,
	};
}

async function list(ctx: Reader, maxPages = Infinity) {
	const recipients = new Set<string>();
	let cursor = '';
	for (let i = 0; i < maxPages; i++) {
		const { data, next_cursor } = await page(ctx, 100, cursor);
		for (const row of data) recipients.add(row.recipient_id);
		if (!next_cursor) break;
		cursor = next_cursor;
	}
	return [...recipients];
}

export async function getUsers(ctx: IExecuteFunctions, index: number) {
	if (ctx.getNodeParameter('returnAll', index, false) === true) {
		const ids = await list(ctx);
		return { data: ids.map((recipient_id) => ({ recipient_id })), next_cursor: null };
	}
	const cursor = String((ctx.getNodeParameter('pageOptions', index, {}) as IDataObject)?.cursor || '');
	return await page(ctx, Number(ctx.getNodeParameter('limit', index, 100)), cursor);
}

export async function registeredRecipients(this: ILoadOptionsFunctions) {
	// Bound editor traffic. Get Users supports full pagination in an execution.
	return (await list(this, 5)).map((id) => ({
		name: id.slice(0, 12) + '…' + id.slice(-6),
		description: id,
		value: id,
	}));
}
