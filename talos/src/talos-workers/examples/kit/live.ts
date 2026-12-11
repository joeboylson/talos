// What an example's live check shares: prints each check's outcome, and fails
// the run if any failed.
export const checker = () => {
  let failed = 0;
  return {
    check: (name: string, passed: boolean, detail = "") => {
      if (!passed) failed += 1;
      console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    },
    done: () => process.exit(failed > 0 ? 1 : 0),
  };
};
