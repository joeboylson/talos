// recipe-box: a worker given too little time to check a box of recipes is
// stopped when its time runs out, and nothing it started is left running.
// Run from the repo root: make example EXAMPLE=recipe-box
import { runExampleWorker } from "../kit/run-example";
import { RECIPE_BOX, recipeBoxView } from "./view";

const { result } = await runExampleWorker(import.meta.dir, RECIPE_BOX);
console.log(recipeBoxView(result).join("\n"));
