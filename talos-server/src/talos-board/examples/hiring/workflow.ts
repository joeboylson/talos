// A small team's hiring workflow, as plain data: what the program would read from a
// YAML or JSON file and hand to readWorkflow. Steps run in the order written here.
export const hiringWorkflow = {
  steps: {
    screen: {
      worker: "read",
      instructions: "Read the application. Say in one line why this person might fit the job.",
      next: ["check-references"],
    },
    "check-references": {
      worker: "read",
      instructions: [
        "Call the referees (the notes say who) and confirm the dates and the reason for leaving.",
        'If a referee can\'t be reached or leaves a gap, add a note "spinoff: <what to find out> | <why>": a task of its own does that, and this one waits for it.',
      ].join("\n"),
      proof: ["references"],
      // A spinoff of this step runs this step again, for just the open question.
      spinoff_to: "check-references",
      max_passes: 2,
      next: ["interview"],
    },
    // Each requirement is ticked by whoever owns it: the worker marks the exercise,
    // the recruiter and the hiring manager tick their own. A task with nothing to
    // tick (a spinoff) skips this step.
    interview: {
      worker: "read",
      ticks: true,
      instructions: 'Tick the requirements you own with a check "pass: <requirement id> <what you saw>". The people who own the others tick those themselves.',
      next: ["offer"],
    },
    // Only for the candidates themselves: a spinoff has no offer to make.
    offer: {
      worker: "edit",
      for: ["candidate"],
      instructions: "Draft the offer letter: the role, the pay and the start date.",
      next: ["answer"],
    },
    answer: {
      wait: "offer-answered",
      for: ["candidate"],
      next: ["done"],
    },
  },
};
