// team-chat-bots: two teams and their chat bots, through one hub.
// Run from the repo root: make example EXAMPLE=team-chat-bots
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runChat, type Teams } from "./chat";

const teams = JSON.parse(readFileSync(join(import.meta.dir, "data", "teams.json"), "utf8")) as Teams;
const runFolder = join(import.meta.dir, "run");
const said: string[] = [];
const say = (line: string) => {
  said.push(line);
  console.log(line);
};

const result = await runChat(teams, say);

mkdirSync(runFolder, { recursive: true });
writeFileSync(join(runFolder, "output.txt"), `${said.join("\n")}\n`);
writeFileSync(join(runFolder, "chats.json"), `${JSON.stringify(result.chats, null, 2)}\n`);
process.exit(result.isOliClosed && result.isDesignClosed ? 0 : 1);
