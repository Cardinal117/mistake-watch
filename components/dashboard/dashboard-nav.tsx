"use client";

import Link from "next/link";
import { AccountCommandPanel } from "@/components/account";
import { BrandLockup } from "@/components/brand";
import type { AccountSummary } from "@/lib/account/types";

type DashboardNavProps = {
  account: AccountSummary;
};

export function DashboardNav({ account }: DashboardNavProps) {
  return (
    <header className="dashboard-chrome-surface fixed inset-x-0 top-0 z-50 border-b border-white/10">
      <div className="relative flex h-16 w-full items-center justify-between gap-3 px-margin-mobile md:gap-4 md:px-margin-desktop">
        <div className="flex min-w-0 items-center gap-4">
          <Link
            aria-label="Mistake Watch dashboard"
            className="room-brand-link relative flex h-14 shrink-0 items-center rounded-md outline-none transition focus-visible:ring-2 focus-visible:ring-primary-fixed-dim/55"
            href="/"
          >
            <BrandLockup compact />
          </Link>
        </div>

        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <AccountCommandPanel account={account} compact nextPath="/" />
        </div>
      </div>
    </header>
  );
}
