"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Users } from "lucide-react";

import { AccountCommandPanel } from "@/components/account";
import { AppShell } from "@/components/layout";
import { Badge, Button, Panel, buttonClassName } from "@/components/ui";
import { RoomLoadingResolved } from "@/components/ui/room-loading/fallback";
import type { AccountSummary } from "@/lib/account/types";
import {
  requestSharedMembershipAction,
  sharedContextAction,
  type SharedContext,
} from "@/lib/rooms/shared-actions";

export function SharedJoinGate({
  roomId,
  invite,
  initial,
  account,
}: {
  roomId: string;
  invite: string;
  initial: SharedContext;
  account: AccountSummary;
}) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const signedIn =
    account.status === "signed-in" &&
    !account.isAnonymous &&
    account.accountStatus === "active";

  function check(request = false) {
    start(async () => {
      try {
        setError("");
        if (request) {
          const r = await requestSharedMembershipAction(roomId, invite);
          if (r.error) {
            setError(r.error);
            return;
          }
        }
        const next = await sharedContextAction(roomId, invite);
        if (next?.state === "approved") router.refresh();
        else if (next) setData(next);
        else setError("This invitation is no longer available.");
      } catch {
        setError("Could not check access. Please retry.");
      }
    });
  }

  return (
    <AppShell className="overflow-x-hidden">
      <RoomLoadingResolved />
      <main className="mx-auto grid min-h-screen w-full max-w-[920px] place-items-center px-margin-mobile py-20 md:px-margin-desktop">
        <Panel className="w-full space-y-6">
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone="cyan">
              <Users className="mr-1.5 h-3.5 w-3.5" aria-hidden />
              Shared Room
            </Badge>
            <span className="technical-label text-on-surface-variant">
              Owner approval required
            </span>
          </div>

          <div className="space-y-3">
            <h1 className="text-headline-lg font-semibold text-on-surface">
              {data.name}
            </h1>
            <p className="max-w-2xl text-body-md text-on-surface-variant">
              This shared room requires the owner&apos;s approval before you can
              enter.
            </p>
          </div>

          {!signedIn ? (
            <AccountCommandPanel
              account={account}
              nextPath={`/rooms/${roomId}?invite=${encodeURIComponent(invite)}`}
            />
          ) : (
            <div className="space-y-4">
              <p className="text-body-md text-on-surface-variant" role="status">
                {data.state === "pending"
                  ? "Your request is waiting for the owner."
                  : data.state === "removed"
                    ? "Access was declined or removed. Only the owner can approve it again."
                    : "Request access to join this room and check back once approved."}
              </p>
              <Button
                disabled={pending}
                onClick={() => check(data.state === "invited")}
              >
                {pending
                  ? "Checking…"
                  : data.state === "invited"
                    ? "Request to join"
                    : "Check approval"}
              </Button>
            </div>
          )}

          {error && (
            <p role="alert" className="text-body-md text-error">
              {error}
            </p>
          )}

          <Link className={buttonClassName({ variant: "ghost" })} href="/">
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Back to your rooms
          </Link>
        </Panel>
      </main>
    </AppShell>
  );
}
