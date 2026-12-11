// A shell that lowers the open-file limit, soft then hard (the hard limit can't
// go below the soft one), then runs the command that follows. A hard limit can't
// be raised again from inside, so the command and everything it starts stay
// under it. If a limit is already lower, the shell leaves it and runs anyway.
// name: what the shell is called in a process list.
export const withOpenFileLimit = (maxOpenFiles: number, name: string): string[] => [
  "/bin/sh",
  "-c",
  `ulimit -Sn ${maxOpenFiles} 2>/dev/null; ulimit -Hn ${maxOpenFiles} 2>/dev/null; exec "$@"`,
  name,
];
