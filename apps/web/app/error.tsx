"use client";
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <h1 className="text-2xl">The data could not be loaded</h1>
      <p className="mt-2 text-soft">The database did not answer. Nothing is shown rather than out-of-date numbers.</p>
      <button onClick={reset} className="mt-5 h-10 rounded-md bg-action px-4 font-semibold text-on-action">Try again</button>
    </div>
  );
}
