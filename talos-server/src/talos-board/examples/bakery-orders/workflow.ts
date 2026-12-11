// The bakery's workflow, as plain data: what the program would read from a YAML or
// JSON file and hand to readWorkflow. Steps run in the order written here.
export const bakeryWorkflow = {
  steps: {
    "check-order": {
      worker: "read",
      // Only for what a customer orders: a spinoff or a follow-up the board makes is
      // already understood, so the board skips this step for them.
      for: ["cake", "loaves", "cookies"],
      instructions: "Read the order. Say in one line what is wanted, for when, and whether anyone has an allergy.",
      next: ["bake"],
    },
    bake: {
      worker: "edit",
      instructions: "Bake what the task says. Say how many came out and how long they baked.",
      next: ["cool"],
    },
    // Nobody works here: the oven timer rings, and the program sends the signal.
    cool: {
      wait: "cooled",
      next: ["taste"],
    },
    taste: {
      worker: "read",
      instructions: [
        "Taste one from the batch: crumb, crust and sweetness.",
        'If part of the batch is wrong, add a note "spinoff: <what to redo> | <why>" and the bakery redoes just that part.',
        'If you notice something outside this order, add a note "followup: <what> | <why>" and it becomes a job of its own.',
      ].join("\n"),
      proof: ["tasted"],
      spinoff_to: "bake",
      // The second tasting is the last: it only confirms the redo fixed it.
      max_passes: 2,
      next: ["hand-over", "bake"],
    },
    // A step that ticks requirements: each is ticked by whoever owns it. A task with
    // nothing to tick skips it.
    "hand-over": {
      worker: "read",
      ticks: true,
      instructions: 'Check each requirement you own and tick it with a check "pass: <requirement id> <what you saw>". The people who own the others tick those themselves.',
      next: ["done"],
    },
  },
};
