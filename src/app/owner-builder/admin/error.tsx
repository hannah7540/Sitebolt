"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function OwnerBuilderAdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[owner-builder/admin]", error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center px-4 py-10">
      <div className="rounded-xl border border-red-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-red-600">
          Owner-Builder admin error
        </p>
        <h1 className="mt-2 text-xl font-bold text-slate-900">
          This page couldn&apos;t load
        </h1>
        <p className="mt-3 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-900">
          {error.message || "Unknown server error"}
        </p>
        {error.digest ? (
          <p className="mt-2 text-xs text-slate-500">Digest: {error.digest}</p>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={reset}
            className="rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-700"
          >
            Try again
          </button>
          <Link
            href="/owner-builder/login"
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Back to login
          </Link>
        </div>
      </div>
    </div>
  );
}
