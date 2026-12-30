import {
	UserError,
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
	type IDataObject,
} from 'n8n-workflow';
import { request } from './api';

export const recipientId = /^[a-f0-9]{64}$/;
type Reader = IExecuteFunctions | ILoadOptionsFunctions;

// Keep the two namespaces distinct even when an organization defines a UI role
// with the same key as a team role. The platform resolves membership on send.
export function roleRecipient(value: unknown): IDataObject {
	if (typeof value === 'string') {
		if (/^role:(owner|admin|editor|publisher|viewer)$/.test(value)) return { role: value.slice(5) };
		if (/^ui_role:[a-z][a-z0-9_]{0,63}$/.test(value)) return { ui_role: value.slice(8) };
	}
	throw new UserError('Choose a team or UI role from the Dashport role list');
}

export async function recipientRoles(this: ILoadOptionsFunctions) {
	const { data } = await request(this, 'roles');
	if (!Array.isArray(data)) throw new UserError('Invalid role list from Dashport');
	const seen = new Set<string>();
	return data.map((row) => {
		if (
			!['role', 'ui_role'].includes(row?.type) ||
			typeof row.key !== 'string' ||
			typeof row.name !== 'string' ||
			!row.name.trim()
		)
			throw new UserError('Invalid role list from Dashport');
		const value = row.type + ':' + row.key;
		roleRecipient(value);
		if (seen.has(value)) throw new UserError('Duplicate role in Dashport role list');
		seen.add(value);
		return {
			name: (row.type === 'role' ? 'Team · ' : 'UI · ') + row.name.trim(),
			description: value,
			value,
		};
	});
}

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
