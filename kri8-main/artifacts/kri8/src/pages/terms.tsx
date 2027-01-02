import { useEffect } from "react";
import { Link } from "wouter";
import { ArrowLeft, FileText, Sparkles } from "lucide-react";

type Block = string | { list: string[] };
type Section = { title: string; body: Block[] };

// Bracketed text, such as [LEGAL ENTITY NAME], is a placeholder the owner must replace
// before publication. The page highlights every placeholder.
const sections: Section[] = [
  {
    title: "1. About these Terms",
    body: [
      "These Terms of Use (“Terms”) are a contract between you and [LEGAL ENTITY NAME], registered in [REGISTRATION DETAILS] with its registered office at [REGISTERED ADDRESS] (“Kri8”, “we”, “us”). They govern your use of the Kri8 website at www.kri8.space, the Kri8 mobile applications, and any related services (together, the “Services”).",
      "By creating an account, or by using the Services, you agree to these Terms. If you do not agree, do not use the Services. Our Privacy Policy at [PRIVACY POLICY URL] explains how we handle personal data and forms part of these Terms.",
      "If you use the Kri8 mobile app, the Apple App Store or Google Play terms that apply to the app also apply to you. Where those store terms conflict with these Terms, the store terms apply to the app only.",
    ],
  },
  {
    title: "2. Eligibility and your account",
    body: [
      "You must be at least [MINIMUM AGE] years old, or the age of digital consent where you live if that is higher, to create an account. If you are a parent or guardian and you allow a minor to use the Services, you are responsible for that use.",
      "You must give accurate information, keep it up to date, and keep your sign-in details secure. Sign-in is provided by our identity provider, Clerk. You are responsible for all activity under your account. Tell us promptly at [SUPPORT EMAIL] if you believe someone else has access to it.",
      "You may hold one personal account. You may not create accounts to evade a suspension, or to impersonate another person or organisation.",
    ],
  },
  {
    title: "3. The Services and AI features",
    body: [
      "Kri8 lets you capture ideas, develop them into branches, plan them on a calendar, share them with people you choose, message your friends, and publish selected ideas on a public profile. It also includes trend information and AI assistance that can analyse an idea, suggest directions, or expand on a topic.",
      "AI output is generated automatically. It may be inaccurate, incomplete or unsuitable for your purpose. You are responsible for checking it before you rely on it or publish it. It is not professional, legal, financial or medical advice.",
      "When you use an AI feature, the content you submit is sent to our AI provider, [AI PROVIDER NAME], to produce the result. See the Privacy Policy for what that provider may do with that content, and whether any of it is used to train models.",
      "Trend information comes from [TREND DATA PROVIDERS] and is provided for information only. Trend data may be delayed, incomplete or removed at the provider’s request.",
      "We may change, add or remove features. Where a change materially reduces a feature you rely on, we will give you reasonable notice where the law requires it.",
    ],
  },
  {
    title: "4. Your content and ownership",
    body: [
      "“Your Content” means the ideas, notes, titles, images, messages and other material you create or submit through the Services.",
      "You keep ownership of Your Content. Nothing in these Terms transfers ownership of Your Content to us.",
      "To run the Services, you grant us a worldwide, non-exclusive, royalty-free licence to host, store, copy, process, display and transmit Your Content, solely as needed to: provide the Services; show it to the people you choose (for example friends, or the public if you publish an idea to your profile); back it up; and protect the Services from abuse. This licence ends when you delete the content or your account, except for copies in backups, which are deleted in the ordinary course as described in section 10.",
      "We will not sell Your Content, and we will not use it to train AI models unless you opt in or we tell you otherwise in the Privacy Policy. [CONFIRM AI TRAINING POSITION]",
      "Private content stays private. An idea is visible on your public profile only if you mark it as visible there. Friends and messages are visible only to the people involved.",
      "You are responsible for Your Content. You confirm that you have the rights needed to submit it, and that it does not infringe anyone else’s rights.",
    ],
  },
  {
    title: "5. Acceptable use",
    body: [
      "You agree not to use the Services to:",
      {
        list: [
          "break the law, or infringe anyone’s intellectual property, privacy or other rights;",
          "post content that is unlawful, hateful, threatening, harassing, defamatory, or that sexualises minors;",
          "share intimate images of another person without their consent, or content that promotes violence or self-harm;",
          "send spam, unsolicited messages, or content designed to deceive or defraud;",
          "impersonate another person or misrepresent your affiliation with anyone;",
          "upload malware, or attempt to probe, scan or test the security of the Services;",
          "scrape, crawl or harvest data from the Services, except through interfaces we provide;",
          "interfere with the Services, bypass rate limits, or use automated means to create accounts or abuse AI features;",
          "use the AI features to generate content that is unlawful or that violates this section.",
        ],
      },
      "We may remove content, restrict features, or suspend accounts that breach this section, as described in sections 6 and 12.",
    ],
  },
  {
    title: "6. Reporting, moderation and appeals",
    body: [
      "If you believe content on Kri8 is illegal or breaks these Terms, report it in the app or on the website, or email [REPORTING EMAIL]. Include the location of the content and, where you can, the reason it is unlawful or breaks these Terms.",
      "We review reports and act on them without undue delay. We may remove or restrict content, or suspend an account, based on a report or on our own checks. [CONFIRM REVIEW TIMESCALES]",
      "When we restrict content or an account, we will tell the affected person what was restricted, the reason, and whether it was based on a report or on our own review, unless the law prevents us from doing so.",
      "If you disagree with a decision, you may appeal by replying to our notice or writing to [APPEALS EMAIL] within [APPEAL WINDOW] days. A person who did not take the original decision will review the appeal.",
      "Where required by law, we report on our moderation activity. [CONFIRM WHETHER TRANSPARENCY REPORTING APPLIES]",
    ],
  },
  {
    title: "7. Friends, messages and blocking",
    body: [
      "Friend requests and messages are sent between people who choose to connect. You can remove a friend or block a person at any time. Blocking stops the two of you from messaging each other and from seeing each other’s live messages, and it removes any friendship between you.",
      "We do not read your private messages as a matter of course. We may access them only to investigate a report, to comply with the law, or to protect people’s safety, and only as far as necessary.",
      "Messages are sent to the person you choose. You are responsible for what you send.",
    ],
  },
  {
    title: "8. Kri8’s intellectual property",
    body: [
      "The Services, including their software, design, logos and text that we create, are owned by us or our licensors and are protected by intellectual property law. These Terms do not give you any right to use our name, logo or brand except as needed to use the Services.",
      "If you send us feedback or suggestions, you allow us to use them without payment or obligation to you.",
    ],
  },
  {
    title: "9. Paid features, subscriptions and refunds",
    body: [
      "[CONFIRM: Kri8 currently has no paid plans. If paid features are introduced, this section applies and must be completed before they are sold.]",
      "Prices, billing periods and taxes will be shown before you buy. A subscription renews automatically at the end of each billing period until you cancel. You can cancel at any time in your App Store or Google Play subscription settings, or in your account on the website, and cancellation takes effect at the end of the current period. [CONFIRM BILLING PROVIDERS]",
      "If you buy through the Apple App Store or Google Play, refunds are handled by Apple or Google under their policies. If you buy on the website, refunds are handled under section 9 of these Terms and the law of your country. [CONFIRM REFUND POLICY]",
      "Where the law gives you a right to cancel a purchase, such as the 14-day right of withdrawal for consumers in the European Union or United Kingdom, that right applies. If you ask for digital content to be delivered straight away, you may lose that right once it has started, as the law allows.",
      "We will give you reasonable advance notice of any change in price, and you may cancel before the change takes effect.",
    ],
  },
  {
    title: "10. Account deletion and your data",
    body: [
      "You can delete your account at any time in the app (Profile), in the website settings, or at www.kri8.space/delete-account. Deleting your account removes your ideas, branches, friendships, messages, device tokens and other content from our live systems, and then removes your sign-in identity.",
      "Deletion is permanent and cannot be undone. Copies in encrypted backups are deleted within [BACKUP RETENTION PERIOD] in the ordinary course. We may keep limited records where the law requires it, such as billing records or records of legal requests, for the period the law requires.",
      "Please read our Privacy Policy for the full list of data we keep, how long we keep it, and your rights, including access, correction, portability and objection where they apply to you.",
    ],
  },
  {
    title: "11. Third-party services",
    body: [
      "The Services rely on third-party providers to work. These include: Clerk (sign-in and identity); Neon (database hosting); Render (API hosting); Vercel (website hosting); Expo (app builds and push notifications); Apple and Google (app distribution and subscriptions); [AI PROVIDER NAME] (AI features); and YouTube Data API (trend information, subject to the YouTube Terms of Service). [CONFIRM COMPLETE LIST]",
      "Third-party services have their own terms and privacy policies. We are not responsible for their content or practices, but we choose them with care and we require them to protect your data.",
      "Links to other websites are provided for convenience only.",
    ],
  },
  {
    title: "12. Suspension and termination",
    body: [
      "You can stop using Kri8 at any time and delete your account as described in section 10.",
      "We may suspend or end your access if you breach these Terms, if we must do so to comply with the law, or if continuing would risk harm to other users or to the Services. Where we can, we will tell you the reason and give you the chance to respond, unless that would be unlawful or would put people at risk.",
      "When access ends, sections 4 (to the extent of licences needed for any remaining copies), 8, 10, 14, 15 and 17 survive.",
    ],
  },
  {
    title: "13. Availability and changes to the Services",
    body: [
      "We work to keep the Services available and secure, but we do not promise they will be uninterrupted or error-free. Scheduled maintenance and unexpected outages may happen. [CONFIRM ANY SERVICE LEVEL COMMITMENT]",
      "We may update these Terms. For significant changes, we will tell you in advance, through the app or by email, and give you a reasonable period to review them before they take effect. If you keep using the Services after the change takes effect, you accept the updated Terms.",
    ],
  },
  {
    title: "14. Disclaimers",
    body: [
      "To the extent the law allows, the Services are provided “as is” and “as available”, without warranties of any kind, express or implied.",
      "Nothing in these Terms excludes or limits any warranty or right that cannot legally be excluded, including rights you have as a consumer under the law where you live.",
    ],
  },
  {
    title: "15. Limitation of liability",
    body: [
      "To the extent the law allows, we are not liable for indirect, consequential or special losses, or for loss of profit, data or goodwill arising from your use of the Services.",
      "Our total liability to you for any claim arising from the Services is limited to [LIABILITY CAP], or the amount you paid us in the 12 months before the claim, whichever is greater. [CONFIRM CAP]",
      "Nothing in these Terms limits liability for death or personal injury caused by negligence, for fraud, or for anything else that cannot be limited by law.",
    ],
  },
  {
    title: "16. Indemnity",
    body: [
      "To the extent the law allows, you will defend and compensate us for losses arising from Your Content, or from your breach of these Terms, where we must respond to a third party’s claim because of it. We will tell you promptly about any claim, and allow you to deal with it, where the law permits.",
    ],
  },
  {
    title: "17. Governing law and disputes",
    body: [
      "These Terms are governed by the laws of [GOVERNING LAW]. If you are a consumer, you also keep the protection of the mandatory consumer laws of the country where you live, and you may bring proceedings in your local courts.",
      "Before starting formal proceedings, please contact us at [SUPPORT EMAIL] so that we can try to resolve the problem. [CONFIRM DISPUTE PROCESS: courts, arbitration or mediation, and any class-action waiver]",
      "Where a dispute arises from an app store purchase, the dispute process of the app store applies in addition to these Terms.",
    ],
  },
  {
    title: "18. General",
    body: [
      "If any part of these Terms is found unenforceable, the rest remains in effect. A failure to enforce a right is not a waiver of that right. You may not transfer your account or these Terms to anyone else without our consent. We may transfer them as part of a merger, acquisition or sale of our business, and we will tell you if that happens.",
    ],
  },
  {
    title: "19. Contact",
    body: [
      "[LEGAL ENTITY NAME]",
      "[REGISTERED ADDRESS]",
      "Support and legal: [SUPPORT EMAIL]",
      "Reports: [REPORTING EMAIL]",
      "Data protection contact: [DATA PROTECTION CONTACT]",
    ],
  },
];

// Highlights every [PLACEHOLDER] so the owner can find what still needs completing.
function Highlighted({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\[[^\]]+\])/g).map((part, i) =>
        part.startsWith("[") && part.endsWith("]") ? (
          <mark key={i} className="rounded bg-[#d4af37]/20 px-1 text-[#f5df9a]">{part}</mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

export default function TermsPage() {
  useEffect(() => {
    const splash = document.getElementById("kri8-splash");
    if (splash && !splash.classList.contains("fade-out")) {
      splash.classList.add("fade-out");
      window.setTimeout(() => splash.remove(), 500);
    }
  }, []);

  return (
    <div className="min-h-[100dvh] bg-[#0d1117] text-white">
      <header className="border-b border-white/10 bg-[#0d1117]/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
          <Link href="/" className="flex items-center gap-2 text-sm text-slate-300 transition-colors hover:text-white">
            <ArrowLeft className="h-4 w-4" />
            Back to Kri8
          </Link>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white">
              <span className="text-[10px] font-black tracking-tighter text-[#1a1f35]">kri8</span>
            </div>
            <span className="font-bold tracking-tight">kri8</span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 py-12 sm:py-16">
        <div className="mb-10 flex items-start gap-4">
          <div className="mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#d4af37]/15 text-[#f3cd57]">
            <FileText className="h-5 w-5" />
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-[#f3cd57]">
              Legal
            </p>
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Terms of Use
            </h1>
            <p className="mt-3 text-sm text-slate-400">
              Version 0.2 (draft). Effective date: [DATE OF APPROVAL]
            </p>
          </div>
        </div>

        <div className="mb-10 flex gap-3 rounded-2xl border border-[#d4af37]/25 bg-[#d4af37]/10 p-4 text-sm leading-6 text-[#f5df9a]">
          <Sparkles className="mt-1 h-4 w-4 shrink-0" />
          <p>
            Draft for legal review, not yet approved. Highlighted items in
            square brackets must be completed by the business, and qualified
            counsel must review the whole document before it is published as
            the final Terms. Until then, do not rely on this text as the
            binding terms of Kri8.
          </p>
        </div>

        <div className="space-y-9 text-[15px] leading-7 text-slate-300">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="mb-3 text-lg font-semibold text-white">
                {section.title}
              </h2>
              <div className="space-y-3 [&_strong]:text-slate-100 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
                {section.body.map((block, i) =>
                  typeof block === "string" ? (
                    <p key={i}><Highlighted text={block} /></p>
                  ) : (
                    <ul key={i}>
                      {block.list.map((item, j) => <li key={j}><Highlighted text={item} /></li>)}
                    </ul>
                  ),
                )}
              </div>
            </section>
          ))}
        </div>

        <footer className="mt-14 border-t border-white/10 pt-6 text-sm text-slate-500">
          <Link href="/" className="text-[#f3cd57] transition-colors hover:text-white">
            Return to Kri8
          </Link>
        </footer>
      </main>
    </div>
  );
}