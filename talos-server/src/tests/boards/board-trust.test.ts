// Who may use a board, on the in-memory boards table, so every `make test`
// checks it; `make test-db` runs the same checks on the emulator's table.
import { fakeBoardsTable } from "../helpers/fakes";
import { describeWhoMayUseABoard } from "./board-routes-harness";

describeWhoMayUseABoard(fakeBoardsTable().table);
