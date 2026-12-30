// Examples describe selected response fields. Error and partial results can omit
// fields, and a single sample cannot establish the shape of every array item.
function fields(value) {
  if (Array.isArray(value)) return { type: 'array', items: {} };
  if (value === null) return {};
  if (typeof value !== 'object') return { type: typeof value };
  return { type: 'object', additionalProperties: true,
    properties: Object.fromEntries(Object.entries(value).filter(([,v]) => v !== undefined).map(([k,v]) => [k,fields(v)])) };
}
export function outputFor(example) {
  return { example, schema: fields(example) };
}
