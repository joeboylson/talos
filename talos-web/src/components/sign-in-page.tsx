import { SERVER_ROUTES, SIGN_IN_CLOSED, SIGN_IN_RESULT_PARAM } from "talos-shared";
import { Logo } from "@/components/blocks";
import { Button } from "@/components/ui/button";
import { SIGN_IN_CLOSED_MESSAGE } from "@/describe";
import { keepPairCodeForSignIn } from "@/pairing-link";
import { useEffect } from "react";

// The name, and the one thing to do.
export const SignInPage = () => {
  // A pairing link opened before signing in: its code waits for after.
  useEffect(keepPairCodeForSignIn, []);
  const wasTurnedAway = new URLSearchParams(location.search).get(SIGN_IN_RESULT_PARAM) === SIGN_IN_CLOSED;

  return (
    <main className="flex min-h-svh centered-page flex-col justify-center gap-(--slag-space-6) px-(--slag-space-5) py-(--slag-space-7)">
      <Logo className="[--dot:8px]" />
      <h1 className="text-display leading-[1.1] font-medium tracking-[-0.03em]">Talos</h1>
      {wasTurnedAway && (
        <p role="alert" className="max-w-measure text-destructive">
          {SIGN_IN_CLOSED_MESSAGE}
        </p>
      )}
      <Button asChild className="h-(--slag-space-7) self-start rounded-full px-(--slag-space-6) hover:bg-brand hover:text-on-brand">
        <a href={SERVER_ROUTES.signIn}>Sign in with GitHub</a>
      </Button>
    </main>
  );
};
