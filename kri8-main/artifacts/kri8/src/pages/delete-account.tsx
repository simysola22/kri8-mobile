import { useEffect } from "react";
import { Link } from "wouter";
import { ArrowLeft } from "lucide-react";

/** Public page: app stores require deletion instructions that work without the app. */
export default function DeleteAccountPage() {
  useEffect(() => {
    const splash = document.getElementById("kri8-splash");
    if (splash && !splash.classList.contains("fade-out")) {
      splash.classList.add("fade-out");
      window.setTimeout(() => splash.remove(), 500);
    }
  }, []);

  return (
    <div className="min-h-[100dvh] bg-[#0d1117] text-white">
      <header className="border-b border-white/10">
        <div className="mx-auto flex max-w-5xl items-center px-5 py-4">
          <Link href="/" className="flex items-center gap-2 text-sm text-slate-300 transition-colors hover:text-white">
            <ArrowLeft className="h-4 w-4" />
            Back to Kri8
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 py-12 sm:py-16">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Delete your Kri8 account</h1>
        <p className="mt-4 text-[15px] leading-7 text-slate-300">
          You can delete your account and its content yourself at any time, on the website or in the app.
        </p>
        <Link
          href="/settings"
          className="mt-6 inline-block rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-[#1a1f35] transition-colors hover:bg-slate-200"
        >
          Sign in and open Settings
        </Link>

        <div className="mt-12 space-y-9 text-[15px] leading-7 text-slate-300 [&_h2]:mb-3 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-white [&_li]:pl-1 [&_ol]:list-decimal [&_ol]:space-y-2 [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
          <section>
            <h2>On the website</h2>
            <ol>
              <li>Sign in and open Settings.</li>
              <li>Under Delete account, choose Delete account.</li>
              <li>Type DELETE and choose Delete permanently.</li>
            </ol>
          </section>
          <section>
            <h2>In the iPhone or Android app</h2>
            <ol>
              <li>Open the Profile tab and scroll to the bottom.</li>
              <li>Tap Delete Account.</li>
              <li>Type DELETE and tap Delete.</li>
            </ol>
          </section>
          <section>
            <h2>What is deleted</h2>
            <ul>
              <li>Your sign-in, email address, name, username and profile.</li>
              <li>Your ideas, branches, notes and calendar dates.</li>
              <li>Your friends, friend requests and blocked accounts.</li>
              <li>Messages you sent or received, including for the other person.</li>
              <li>The devices registered for your notifications.</li>
            </ul>
          </section>
          <section>
            <h2>When it happens</h2>
            <p>
              Deletion starts immediately and cannot be undone. Copies in database backups are not used by
              Kri8 and are removed when those backups expire.
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
