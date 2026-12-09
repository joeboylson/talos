// Checks every reader uses on values it doesn't trust yet.

export const fieldOf = (value: object, field: string): unknown => Reflect.get(value, field);

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const isTextUpTo = (value: unknown, maxLength: number): value is string => typeof value === "string" && value.length <= maxLength;
