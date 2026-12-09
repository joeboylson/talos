// cli-login: a command-line tool logs in by showing a code to type on the web.
// Run from the repo root: make example EXAMPLE=cli-login
import { join } from "node:path";
import { collectLines, keepRun } from "../kit/kit";
import { runLogin, type Login } from "./login";

const login = (await Bun.file(join(import.meta.dir, "data", "login.json")).json()) as Login;
const { said, say } = collectLines();
await runLogin(login, say);
keepRun(join(import.meta.dir, "run"), said);
console.log(`\nThe run is in ${join(import.meta.dir, "run")}`);
