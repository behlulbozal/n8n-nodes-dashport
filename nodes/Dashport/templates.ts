import {
	UserError,
	type IDataObject,
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
} from 'n8n-workflow';
import { request, variables } from './api';

const answerTypes = ['approval', 'choice', 'form', 'confirm', 'text'];
export const templateTypes: Record<string, (string | null)[]> = {
	approval: ['approval'],
	choice: ['choice'],
	form: ['form'],
	file: ['file'],
	refresh: ['refresh'],
	openPage: [null],
	broadcast: [null],
	sendToRole: [null],
	sendAndWait: answerTypes,
	send: [null, ...answerTypes],
};

type Template = {
	id: string;
	answer_type: string | null;
	team_answer_type?: string | null;
	answer_config?: { origin?: string; widget_id?: string };
	target_view?: string;
	title: string;
	name: string;
	body: string;
	revision: number;
	variables?: Record<string, { type: string; max_length: number; values?: string[] }>;
};

export async function listTemplates(ctx: IExecuteFunctions | ILoadOptionsFunctions): Promise<Template[]> {
	const { data } = await request(ctx, 'templates');
	if (!Array.isArray(data) || data.some((row) => typeof row?.id !== 'string'))
		throw new UserError('Invalid template list');
	return data as Template[];
}

function allowedAnswers(operation: string, type?: unknown) {
	if (operation !== 'sendAndWait' || type == null || type === 'any') return templateTypes[operation];
	if (typeof type !== 'string' || !answerTypes.includes(type))
		throw new UserError('Select a supported question type');
	return [type];
}

function matches(row: Template, operation: string, types: (string | null)[] | undefined) {
	if (row.team_answer_type != null) {
		return operation === 'sendToRole' && row.answer_type === null && answerTypes.includes(row.team_answer_type);
	}
	return !types || types.includes(row.answer_type);
}

export async function approvedTemplates(this: ILoadOptionsFunctions) {
	const templates = await listTemplates(this);
	const types = allowedAnswers(
		String(this.getCurrentNodeParameter('operation')),
		this.getCurrentNodeParameter('questionType'),
	);
	return templates
		.filter((row) => matches(row, String(this.getCurrentNodeParameter('operation')), types))
		.map((template) => {
			const target = [template.target_view, template.answer_config?.widget_id, template.answer_config?.origin]
				.filter(Boolean)
				.join(' / ');
			return {
				name: [
					template.title,
					template.name + ' v' + template.revision + ' (' + (template.team_answer_type ? 'team ' + template.team_answer_type : template.answer_type ?? 'notification') + ')',
					target,
				]
					.filter(Boolean)
					.join(' · '),
				value: String(template.id),
				description: String(template.body),
			};
		});
}

export async function templateVariables(this: ILoadOptionsFunctions) {
	const id = this.getCurrentNodeParameter('templateId');
	if (!id) return [];
	const template = (await listTemplates(this)).find((row) => row.id === id);
	return Object.entries(template?.variables ?? {}).map(([key, spec]) => ({
		name: key,
		value: key,
		description:
			spec.type +
			' · ' +
			spec.max_length +
			' characters' +
			(spec.values ? ' · ' + spec.values.join(', ') : ''),
	}));
}

export function inputVariables(ctx: IExecuteFunctions, index: number) {
	if (ctx.getNodeParameter('variableMode', index, 'json') !== 'fields') {
		return variables(ctx.getNodeParameter('variables', index, '{}'));
	}
	const fields = ctx.getNodeParameter('variableFields', index, {}) as IDataObject;
	const entries = fields?.values ?? [];
	if (!Array.isArray(entries)) throw new UserError('Choose template variables from the list');
	const values = new Map<string, string>();
	for (const row of entries) {
		if (typeof row?.name !== 'string' || !row.name || values.has(row.name))
			throw new UserError('Select each named template variable once');
		if (typeof row.value !== 'string' && typeof row.value !== 'number')
			throw new UserError('Use text or a number for each template variable');
		values.set(row.name, String(row.value));
	}
	return variables(Object.fromEntries(values));
}

export function approved(
	templates: Template[],
	id: string,
	operation: string,
	values: IDataObject,
	type?: unknown,
) {
	const template = templates.find((row) => row.id === id);
	if (!template || !matches(template, operation, allowedAnswers(operation, type))) {
		throw new UserError('Choose an approved template matching this operation');
	}
	if (template.variables) {
		const specs = Object.entries(template.variables);
		if (specs.length !== Object.keys(values).length || specs.some(([key]) => !Object.hasOwn(values, key)))
			throw new UserError('Provide exactly the variables listed on the approved template');
		for (const [key, spec] of specs) {
			const value = String(values[key]);
			if (Array.from(value).length > spec.max_length || (spec.values && !spec.values.includes(value)))
				throw new UserError('Check variable lengths and allowed values on the approved template');
		}
	}
	return template;
}
