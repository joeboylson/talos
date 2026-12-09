// The pure part of tv-sign-in: how a code gets typed on a phone, and what the
// TV's screen says.

// Phones lowercase and space things; the hub takes the code however it's typed.
export const typeOnPhone = (code: string): string => ` ${code.toLowerCase().replace("-", " ")} `;

export const tvScreen = (step: "code" | "approved" | "shows", detail: string): string => {
  if (step === "code") return `TV:    go to tv.example/link and enter ${detail}`;
  if (step === "approved") return `TV:    signed in as ${detail}`;
  return `TV:    continue watching: ${detail}`;
};
