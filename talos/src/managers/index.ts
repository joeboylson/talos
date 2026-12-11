// Managers (see "manager" in docs/GLOSSARY.md): Claude Code that talos starts
// to work its share of a board, with a token it can't choose, only its own
// commands, and a hook before every tool call. The server holds the rules.
export { endManagerSession, managerSessions, runManagersCommand, type ManagerSessions } from "./managers-commands";
export { refuseForManager } from "./manager-rules";
