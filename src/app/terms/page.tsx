import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms of Service | Creafy",
  description:
    "Terms of Service for Creafy, the AI video generation service operated by MINI ECOM LTDA, including accounts, subscriptions, credits, billing, and acceptable use.",
  robots: {
    index: true,
    follow: true,
  },
};

const CONTACT_EMAIL = "support@creafy.ai";

export default function TermsOfServicePage() {
  return (
    <div className="min-h-screen bg-[#F6F6F8] text-[#252b37]">
      <nav className="pt-6 pb-4 bg-[#F6F6F8]">
        <div className="container-main flex items-center justify-between">
          <a
            href="/"
            className="flex items-center gap-2 text-[22px] font-extrabold text-[#1a1a1a] tracking-tight no-underline"
          >
            <span className="w-9 h-9 bg-[#1a1a1a] rounded-lg flex items-center justify-center text-white text-[20px] font-extrabold">
              C
            </span>
            creafy
          </a>
          <a
            href="https://app.creafy.ai"
            className="text-[14px] font-medium text-[#555] hover:text-[#1a1a1a] transition-colors no-underline"
          >
            Log in
          </a>
        </div>
      </nav>

      <main className="container-main pb-16">
        <article className="max-w-3xl mx-auto bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-10 md:px-12 md:py-14">
          <h1 className="text-[32px] md:text-[40px] font-extrabold text-[#1a1a1a] tracking-tight">
            Terms of Service
          </h1>
          <p className="mt-3 text-[15px] text-[#666]">
            Effective Date: December 22, 2026
          </p>

          <p className="mt-6 text-[16px] leading-relaxed text-[#444]">
            These Terms of Service (&quot;Terms&quot;) govern your access to and use of
            Creafy, an AI video generation service operated by MINI ECOM LTDA
            (&quot;Creafy,&quot; &quot;we,&quot; &quot;us,&quot; or &quot;our&quot;). Creafy
            operates the websites and application at{" "}
            <a href="https://creafy.ai" className="text-[#1a1a1a] underline">
              https://creafy.ai
            </a>{" "}
            and{" "}
            <a href="https://app.creafy.ai" className="text-[#1a1a1a] underline">
              https://app.creafy.ai
            </a>
            . Please read these Terms carefully. By using Creafy, you agree to them.
          </p>
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            Our{" "}
            <a href="/privacy-policy" className="text-[#1a1a1a] underline">
              Privacy Policy
            </a>{" "}
            explains how we collect and use personal information. Questions about these
            Terms can be sent to{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-[#1a1a1a] underline">
              {CONTACT_EMAIL}
            </a>
            .
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Acceptance of Terms
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            By accessing or using Creafy, creating an account, or purchasing a
            subscription, you agree to these Terms and to our Privacy Policy. If you
            use Creafy on behalf of a company or other organization, you represent that
            you have authority to bind that organization, and &quot;you&quot; includes
            that organization. If you do not agree, do not use the service.
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Description of Service
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            Creafy is a software-as-a-service product for AI video generation. You can
            submit scripts, images, videos, and related settings, and Creafy generates
            videos, including video ads, using artificial intelligence. Features,
            models, output quality, and availability may change as we improve the
            product. We may add, modify, or discontinue features with or without
            notice, provided that we continue to offer the core paid service during an
            active subscription period or refund unused prepaid fees as required by
            law.
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Accounts and Eligibility
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            You must be at least 18 years old, or the age of majority where you live,
            to create an account or purchase a subscription. Creafy is not intended for
            children. You agree to provide accurate account information and to keep
            your login method secure. You are responsible for activity that occurs
            under your account. Notify us promptly at{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-[#1a1a1a] underline">
              {CONTACT_EMAIL}
            </a>{" "}
            if you believe your account has been used without authorization.
          </p>
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            We may refuse, suspend, or close an account if we reasonably believe the
            information is inaccurate, the account is being misused, or continued
            access would violate these Terms or applicable law.
          </p>

          <h2 id="refunds" className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight scroll-mt-8">
            Subscriptions, Credits, and Billing
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            Creafy offers paid subscription plans billed monthly or annually. Plan
            prices, included features, and credit amounts are shown at checkout and in
            the application. Payments are processed by Stripe. You authorize us and
            Stripe to charge the payment method you provide for recurring subscription
            fees and any applicable taxes.
          </p>
          <ul className="mt-4 list-disc pl-5 space-y-3 text-[16px] leading-relaxed text-[#444]">
            <li>
              <span className="font-semibold text-[#1a1a1a]">Monthly plans.</span>{" "}
              Monthly subscriptions renew automatically each month until you cancel.
              Credits included with a monthly plan are allocated for that billing
              period.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">Annual plans.</span>{" "}
              Annual subscriptions are billed once per year and renew automatically
              until you cancel. Credits included with an annual plan are allocated
              monthly during the annual term.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">Non-accumulating credits.</span>{" "}
              Unused credits do not roll over and do not accumulate. At the start of
              each monthly credit period, unused credits from the previous period
              expire and your credit balance resets to the amount included with your
              plan.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">Cancellation.</span> You
              may cancel your subscription at any time. Cancellation stops future
              renewals. Unless we state otherwise or the law requires a refund, fees
              already paid are non-refundable, and you keep access through the end of
              the current paid period.
            </li>
          </ul>
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            We may change plan prices or credit amounts. If we do, the new price
            applies to later renewal periods after we give notice. If you do not agree
            to a price change, you may cancel before the next renewal.
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Acceptable Use
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            You may use Creafy only for lawful purposes and in accordance with these
            Terms. You agree not to use the service to create, upload, or distribute
            content that is:
          </p>
          <ul className="mt-4 list-disc pl-5 space-y-2 text-[16px] leading-relaxed text-[#444]">
            <li>Unlawful, fraudulent, or deceptive.</li>
            <li>Infringing of any copyright, trademark, privacy, publicity, or other right.</li>
            <li>Harmful, harassing, hateful, or exploitative, including sexual content involving minors.</li>
            <li>Intended to impersonate a real person without authorization, or to mislead others about the origin of a video.</li>
            <li>Malware, or an attempt to interfere with, probe, or disrupt the service or other users.</li>
          </ul>
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            You are solely responsible for the scripts, images, videos, likenesses, and
            other materials you submit, and for how you use generated videos. You must
            have all rights and consents needed for the content you upload, including
            rights to any person&apos;s name, image, or likeness.
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            User Content and Intellectual Property
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            You retain ownership of the content you submit to Creafy. You grant MINI
            ECOM LTDA a worldwide, non-exclusive license to host, process, reproduce,
            and transmit that content solely to operate, secure, and improve the
            service, to generate the videos you request, and to comply with law.
          </p>
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            As between you and Creafy, and subject to these Terms and any third-party
            rights, you own the videos generated for your account from your inputs.
            You may use those videos for lawful commercial purposes, including paid
            advertising, provided you have the rights required for your inputs and
            your use.
          </p>
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            Creafy, including the software, branding, models we provide, and the look
            and feel of the service, is owned by MINI ECOM LTDA or its licensors. These
            Terms do not grant you any right to copy, reverse engineer, or resell the
            service, except as allowed by law.
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Disclaimers and Limitation of Liability
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            Creafy is provided on an &quot;as is&quot; and &quot;as available&quot;
            basis. AI-generated output may be inaccurate, incomplete, or unsuitable
            for a particular use. To the fullest extent permitted by law, we disclaim
            all warranties, whether express, implied, or statutory, including
            merchantability, fitness for a particular purpose, and non-infringement.
            We do not warrant that the service will be uninterrupted, error-free, or
            that generated videos will meet your requirements or achieve any business
            result.
          </p>
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            To the fullest extent permitted by law, MINI ECOM LTDA and its officers,
            employees, and suppliers will not be liable for any indirect, incidental,
            special, consequential, or punitive damages, or for lost profits, lost
            data, or business interruption, arising out of or related to your use of
            Creafy. Our total liability for any claim arising out of these Terms or
            the service will not exceed the amounts you paid to Creafy for the
            service in the three months before the claim. Some jurisdictions do not
            allow certain limitations, so some of the above may not apply to you.
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Termination
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            You may stop using Creafy at any time and may cancel your subscription as
            described above. We may suspend or terminate your access if you violate
            these Terms, if required by law, or if we discontinue the service. Upon
            termination, your right to use Creafy ends. Provisions that by their
            nature should survive, including ownership, disclaimers, limitation of
            liability, and governing law, will survive termination.
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Changes to These Terms
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            We may update these Terms from time to time. When we do, we will change
            the Effective Date at the top of this page. The current version is always
            published at{" "}
            <a href="https://creafy.ai/terms" className="text-[#1a1a1a] underline">
              https://creafy.ai/terms
            </a>
            . Continued use of Creafy after an update means you accept the revised
            Terms. If you do not agree, stop using the service and cancel your
            subscription.
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Governing Law
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            These Terms are governed by the laws of the Federative Republic of Brazil,
            without regard to conflict-of-law rules. Courts located in Brazil will
            have exclusive jurisdiction over disputes arising out of these Terms or
            the service, except where mandatory consumer protection law gives you the
            right to bring a claim in another forum.
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Contact
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            Questions about these Terms can be sent to:
          </p>
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            Creafy
            <br />
            MINI ECOM LTDA
            <br />
            <a href="https://creafy.ai" className="text-[#1a1a1a] underline">
              https://creafy.ai
            </a>
            <br />
            <a href="https://app.creafy.ai" className="text-[#1a1a1a] underline">
              https://app.creafy.ai
            </a>
            <br />
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-[#1a1a1a] underline">
              {CONTACT_EMAIL}
            </a>
          </p>
        </article>
      </main>

      <footer className="py-8 bg-[#F5F5F7]">
        <div className="container-main flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <p className="text-[12px] text-[#666]">&copy; 2026 Creafy.ai · Mini Ecom Ltda. All rights reserved.</p>
          <a
            href={`mailto:${CONTACT_EMAIL}`}
            className="text-[12px] text-[#666] hover:text-[#1a1a1a] transition-colors no-underline"
          >
            {CONTACT_EMAIL}
          </a>
        </div>
      </footer>
    </div>
  );
}
