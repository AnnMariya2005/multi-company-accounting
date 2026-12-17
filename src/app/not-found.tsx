import Link from "next/link";

export default function NotFoundPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="max-w-md w-full rounded-lg border border-slate-200 bg-white p-6 text-center shadow-sm">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-400">404</div>
        <h1 className="mt-1 text-lg font-semibold text-slate-900">Page Not Found</h1>
        <p className="mt-1 text-xs text-slate-600">The requested accounting screen does not exist.</p>
        <Link
          href="/"
          className="mt-4 inline-block rounded-md bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700"
        >
          Return Home
        </Link>
      </div>
    </div>
  );
}
