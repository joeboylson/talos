// The pure part: what the household needs to do next, as lines.
import { whatsNext, type Board } from "../../index";

export const nextLines = (board: Board): string[] => {
  const { toCheck, toAssign, held } = whatsNext(board);
  return [
    ...toCheck.map(({ task, fhir }) => `  read ${fhir.owner.display}'s report on ${task} (${fhir.status})`),
    ...toAssign.map(({ id }) => `  give ${id} to someone`),
    ...held.map(({ id }) => `  ${id} waits for a person`),
  ];
};
