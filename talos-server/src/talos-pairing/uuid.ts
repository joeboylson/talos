// Device and pairing ids are only ever made by randomUUID, so anything else
// (like a huge made-up id) is turned down before a store is asked about it.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isUuid = (text: string): boolean => UUID_PATTERN.test(text);
