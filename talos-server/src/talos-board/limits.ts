// The sizes a report is held to, and how many tries a step gets.
export const ASSIGNMENT_LIMITS = {
  // A report is a short status, not a document.
  maxReportBytes: 4000,
  maxTextLength: 300,
  maxIdLength: 100,
  // Failed tries in a row at one step before the task waits for a person.
  maxFailedTries: 2,
} as const;
