// Checks the arguments of a tool call against the tool's input schema.
//
// It understands exactly what the schemas in tools.mjs use: an object of
// named options, each of them text, a number or true/false, with or without
// limits. A problem is worded for the assistant that made the call, so that
// it can correct itself.

/**
 * @param {{ properties?: Record<string, object>, required?: string[] }} schema
 * @param {unknown} given what the call passed as `arguments`
 * @returns {{ ok: true, value: Record<string, unknown> } | { ok: false, problem: string }}
 */
export function checkArguments(schema, given) {
    const properties = schema.properties ?? {};
    const required = schema.required ?? [];
    const names = Object.keys(properties);
    const takes =
        names.length === 0
            ? 'This tool takes no options.'
            : 'It takes: ' +
              names.map(name => `${name} (${kind(properties[name])}${required.includes(name) ? '' : ', optional'})`).join(', ') +
              '.';
    const problem = what => ({ ok: false, problem: `${what}. ${takes}` });

    if (given === undefined || given === null) given = {};
    if (typeof given !== 'object' || Array.isArray(given)) {
        return problem('the arguments have to be an object of named options');
    }

    for (const name of Object.keys(given)) {
        if (!Object.hasOwn(properties, name)) return problem(`"${name}" is not an option of this tool`);
    }

    const value = {};
    for (const name of names) {
        if (!Object.hasOwn(given, name)) {
            if (required.includes(name)) return problem(`"${name}" is missing`);
            continue;
        }
        const checked = checkOne(name, properties[name], given[name]);
        if (checked.problem) return problem(checked.problem);
        value[name] = checked.value;
    }
    return { ok: true, value };
}

function checkOne(name, property, given) {
    switch (property.type) {
        case 'string': {
            if (typeof given !== 'string') return { problem: `"${name}" has to be text` };
            const text = given.trim();
            if (text.length < (property.minLength ?? 0)) {
                return { problem: text.length === 0 ? `"${name}" is empty` : `"${name}" is too short` };
            }
            if (text.length > (property.maxLength ?? Infinity)) {
                return { problem: `"${name}" can be at most ${property.maxLength} characters long` };
            }
            return { value: text };
        }
        case 'number': {
            if (typeof given !== 'number' || !Number.isFinite(given)) return { problem: `"${name}" has to be a number` };
            const minimum = property.minimum ?? -Infinity;
            const maximum = property.maximum ?? Infinity;
            if (given < minimum || given > maximum) {
                return { problem: `"${name}" has to be between ${minimum} and ${maximum}` };
            }
            return { value: given };
        }
        case 'boolean':
            if (typeof given !== 'boolean') return { problem: `"${name}" has to be true or false` };
            return { value: given };
        default:
            throw new Error(`schema.mjs does not know the type ${property.type} of "${name}"`);
    }
}

function kind(property) {
    if (property.type === 'string') return 'text';
    if (property.type === 'boolean') return 'true or false';
    if (property.minimum !== undefined && property.maximum !== undefined) {
        return `a number from ${property.minimum} to ${property.maximum}`;
    }
    return 'a number';
}
