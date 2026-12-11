// A support desk's workflow, as plain data: what the program would read from a YAML
// or JSON file and hand to readWorkflow. Steps run in the order written here.
export const supportWorkflow = {
  steps: {
    triage: {
      worker: "read",
      instructions: "Read the ticket. Say in one line what the customer wants and which order it is about.",
      next: ["reply"],
    },
    reply: {
      worker: "edit",
      instructions: [
        "Write the reply to the customer.",
        'If the customer raised a second problem, add a note "followup: <what> | <why>": it becomes a ticket of its own, after this one.',
      ].join("\n"),
      next: ["review"],
    },
    // The reviewer decides: "pass" sends it on, "next:reply" sends it back to be rewritten.
    review: {
      worker: "read",
      instructions: "Check the reply against the policy and the style guide. Give one decision: pass, or next:reply with a note saying what to change.",
      proof: ["policy"],
      next: ["sign-off", "reply"],
    },
    // Some requirements are for the desk's worker, some for another team: each is
    // ticked by its owner. A ticket with nothing to tick skips this step.
    "sign-off": {
      worker: "read",
      ticks: true,
      instructions: 'Tick the requirements you own with a check "pass: <requirement id> <what you saw>". Finance ticks the refund itself.',
      next: ["send"],
    },
    send: {
      worker: "edit",
      instructions: "Send the reply to the customer.",
      next: ["await-customer"],
    },
    // Nobody works here: the ticket stays open until the customer answers.
    "await-customer": {
      wait: "customer-replied",
      next: ["done"],
    },
  },
};
