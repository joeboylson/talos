import { ArrowRightIcon, TriangleAlertIcon, UserRoundIcon } from "lucide-react";
import type { AccountLimitShown, AccountShown, AccountsShown } from "talos-shared";
import { Block } from "@/components/blocks";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatRunTime } from "@/loop-form";

const FULL_PERCENT = 100;
const HELD_REASON = "held";

// The account a session runs on.
export const AccountTag = ({ account }: { account: string }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span aria-label={`Account ${account}`} className="inline-flex shrink-0 items-center gap-(--slag-space-1) text-xs text-muted-foreground">
        <UserRoundIcon aria-hidden className="size-3.5" />
        <bdi>{account}</bdi>
      </span>
    </TooltipTrigger>
    <TooltipContent>Account</TooltipContent>
  </Tooltip>
);

// A warning with its word, and what went wrong on hover.
const Warning = ({ word, detail }: { word: string; detail: string }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span className="inline-flex items-center gap-(--slag-space-1) text-warning">
        <TriangleAlertIcon aria-hidden className="size-3.5" />
        <span className="tag">{word}</span>
      </span>
    </TooltipTrigger>
    <TooltipContent>{detail}</TooltipContent>
  </Tooltip>
);

// Thin like a progress bar. A limit can go past 100%, but the bar stops at full.
const LimitUsage = ({ account, limit }: { account: string; limit: AccountLimitShown }) => {
  const percent = Math.round(limit.percent);
  return (
    <div className="contents">
      <span className="text-muted-foreground">{limit.name}</span>
      <div
        role="progressbar"
        aria-label={`${account} ${limit.name}`}
        aria-valuemin={0}
        aria-valuemax={FULL_PERCENT}
        aria-valuenow={Math.min(percent, FULL_PERCENT)}
        aria-valuetext={`${percent}%`}
        className="block-none relative h-[calc(var(--dot)*7)] self-center text-foreground/50"
      >
        <div className="block-done absolute inset-y-0 left-0 text-foreground" style={{ width: `${Math.min(percent, FULL_PERCENT)}%` }} />
      </div>
      <span className="tabular-nums">
        {percent}%{limit.resetsAtMs !== null && <span className="text-muted-foreground"> · {formatRunTime(limit.resetsAtMs)}</span>}
      </span>
    </div>
  );
};

const AccountUsage = ({ account, current, reason }: { account: AccountShown; current: string | null; reason: string }) => {
  const isInUse = account.name === current;
  return (
    <div className="flex flex-col gap-(--slag-space-2)">
      <div className="flex flex-wrap items-center gap-(--slag-space-3)">
        <bdi className="text-sm">{account.name}</bdi>
        {isInUse && (
          <span className="inline-flex items-center gap-(--slag-space-2) text-success">
            <Block fill="done" />
            <span className="tag">In use</span>
          </span>
        )}
        {isInUse && reason === HELD_REASON && <span className="tag text-muted-foreground">Held</span>}
        {account.isRefused && <Warning word="Login refused" detail="talos accounts add" />}
        {account.problem && <Warning word="Usage not read" detail={account.problem} />}
      </div>
      {account.limits.length > 0 && (
        <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-(--slag-space-3) gap-y-(--slag-space-1) text-xs">
          {account.limits.map((limit) => (
            <LimitUsage key={limit.name} account={account.name} limit={limit} />
          ))}
        </div>
      )}
    </div>
  );
};

// What switching follows: the accounts in order, and the percent each limit moves at.
const RulesLine = ({ rules }: { rules: NonNullable<AccountsShown["rules"]> }) => (
  <div role="group" aria-label="Switching rules" className="flex flex-wrap items-center gap-x-(--slag-space-3) gap-y-(--slag-space-1) text-xs text-muted-foreground">
    <span className="inline-flex items-center gap-(--slag-space-1)">
      {rules.order.map((name, index) => (
        <span key={name} className="inline-flex items-center gap-(--slag-space-1)">
          {index > 0 && <ArrowRightIcon role="img" aria-label="then" className="size-3" />}
          <bdi>{name}</bdi>
        </span>
      ))}
    </span>
    {Object.entries(rules.moveAt).map(([limit, percent]) => (
      <span key={limit} className="tabular-nums">
        {limit} {percent}%
      </span>
    ))}
    {rules.isNotifyOnly && <span className="tag">Notify only</span>}
    {rules.isMovingBack && <span className="tag">Moves back</span>}
  </div>
);

// A machine's accounts, under its row; nothing for a machine with none.
export const MachineAccounts = ({ machineName, accounts }: { machineName: string; accounts: AccountsShown | null }) => {
  if (!accounts || accounts.accounts.length === 0) return null;
  return (
    <section aria-label={`${machineName} accounts`} className="flex basis-full flex-col gap-(--slag-space-4) md:*:max-w-[610px]">
      {accounts.accounts.map((account) => (
        <AccountUsage key={account.name} account={account} current={accounts.current} reason={accounts.reason} />
      ))}
      {accounts.rules && <RulesLine rules={accounts.rules} />}
    </section>
  );
};
