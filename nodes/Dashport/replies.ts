import { UserError, type IDataObject, type IExecuteFunctions } from 'n8n-workflow';
import { PanelError, request, uuid } from './api';
import { resume } from './continuation';

function invalid(): never {
	throw new PanelError(422, 'Expected a delivery UUID and a reply matching the approved question');
}

function formAnswer(fields: unknown, value: unknown) {
	if (
		!Array.isArray(fields) ||
		!fields.length ||
		fields.length > 8 ||
		!value ||
		typeof value !== 'object' ||
		Array.isArray(value)
	)
		invalid();
	const result: Record<string, string> = {};
	for (const field of fields) {
		const name = field?.name;
		if (
			typeof name !== 'string' ||
			!/^[a-z][a-z0-9_]{0,31}$/.test(name) ||
			typeof field.required !== 'boolean' ||
			Object.hasOwn(result, name)
		)
			invalid();
		const input = Object.hasOwn(value, name) ? (value as IDataObject)[name] : '';
		if (
			typeof input !== 'string' ||
			(field.required && !input.trim()) ||
			Array.from(input.trim()).length > 2000
		)
			invalid();
		result[name] = input.trim();
	}
	if (Object.keys(value).some((name) => !Object.hasOwn(result, name))) invalid();
	return result;
}

async function validate(
	ctx: IExecuteFunctions,
	user: IDataObject,
	type: string,
	id: string,
	answer: unknown,
) {
	if (type === 'form' || type === 'choice') {
		const { data } = await request(ctx, 'questions/list', user);
		const item =
			Array.isArray(data) && data.find((row) => row.delivery_id === id && row.answer_type === type);
		if (!item) throw new PanelError(409, 'Question already answered or expired');
		const config = item.answer_config;
		if (type === 'form') return formAnswer(config?.fields, answer);
		if (typeof answer !== 'string' || !Array.isArray(config?.options) || !config.options.includes(answer))
			invalid();
		return answer;
	}
	if (typeof answer !== 'string') invalid();
	if (type === 'text' && answer.trim() && Array.from(answer.trim()).length <= 2000) return answer.trim();
	if (type === 'confirm' && ['yes', 'no'].includes(answer)) return answer;
	if (type === 'approval' && ['approve', 'reject', 'clarify'].includes(answer)) return answer;
	if ((type === 'file' && answer === 'opened') || (type === 'refresh' && answer === 'refreshed'))
		return answer;
	return invalid();
}

export async function claim(
	ctx: IExecuteFunctions,
	user: IDataObject,
	body?: IDataObject,
): Promise<IDataObject> {
	const { delivery_id, answer_type } = body ?? {};
	if (typeof delivery_id !== 'string' || !uuid.test(delivery_id) || typeof answer_type !== 'string')
		invalid();
	const answer = await validate(ctx, user, answer_type, delivery_id, body?.answer);
	const response = await request(ctx, 'questions/' + delivery_id + '/claim', { ...user, answer_type });
	const receipt = response.data as IDataObject;
	if (
		receipt?.delivery_id !== delivery_id ||
		receipt.answer_type !== answer_type ||
		typeof receipt.request_id !== 'string' ||
		!receipt.request_id ||
		typeof receipt.template_id !== 'string' ||
		!uuid.test(receipt.template_id)
	)
		throw new UserError('Invalid question receipt');
	const data = {
		delivery_id,
		answer_type,
		request_id: receipt.request_id,
		template_id: receipt.template_id,
		...user,
		answer,
	};
	if (!receipt.wait_ref) return { data };
	try {
		await resume(ctx, String(receipt.wait_ref), { ...data, status: 'answered' });
		return { data: { ...data, wait_status: 'resumed' } };
	} catch {
		// The single-use claim has been consumed. Preserve the authenticated
		// answer for a recovery branch without exposing the private resume URL.
		return { data: { ...data, wait_status: 'resume_failed' } };
	}
}
