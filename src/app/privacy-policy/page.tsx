import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy | Creafy",
  description:
    "How Creafy collects, uses, and protects personal information, and how any user can request access, correction, or deletion of their account and data.",
  robots: {
    index: true,
    follow: true,
  },
};

const CONTACT_EMAIL = "support@creafy.ai";

export default function PrivacyPolicyPage() {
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
            Privacy Policy
          </h1>
          <p className="mt-3 text-[15px] text-[#666]">
            Effective Date: December 17, 2026
          </p>

          <p className="mt-6 text-[16px] leading-relaxed text-[#444]">
            Creafy (&quot;Creafy,&quot; &quot;we,&quot; &quot;us,&quot; or &quot;our&quot;) operates the
            websites and application at{" "}
            <a href="https://creafy.ai" className="text-[#1a1a1a] underline">
              https://creafy.ai
            </a>{" "}
            and{" "}
            <a href="https://app.creafy.ai" className="text-[#1a1a1a] underline">
              https://app.creafy.ai
            </a>
            . Creafy is an AI video generation service that turns scripts into video ads.
            This Privacy Policy explains what information we collect, how we use it, who we
            share it with, and how you can access, correct, or delete it.
          </p>
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            This page is public. You do not need an account to read it or to submit a
            privacy request. To ask us to delete your data, email{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-[#1a1a1a] underline">
              {CONTACT_EMAIL}
            </a>
            . Instructions are in{" "}
            <a href="#your-rights" className="text-[#1a1a1a] underline">
              Your Rights and Data Deletion
            </a>
            .
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Information We Collect
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            We collect the following information when you use Creafy:
          </p>
          <ul className="mt-4 list-disc pl-5 space-y-3 text-[16px] leading-relaxed text-[#444]">
            <li>
              <span className="font-semibold text-[#1a1a1a]">Email address.</span> We
              collect your email when you subscribe, create an account, request a login
              link, or contact us.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">Account and authentication data.</span>{" "}
              We store account identifiers and the information needed to sign you in,
              including magic-link login requests and session data.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">Billing and subscription status.</span>{" "}
              Subscriptions are processed by Stripe. We receive billing and subscription
              status, such as whether a subscription is active, along with Stripe customer
              identifiers. We do not store full payment card numbers. Card details are
              entered on Stripe and handled by Stripe.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">Scripts and generated videos.</span>{" "}
              We store scripts you submit and the videos generated for your account so we
              can provide the service.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">Basic technical and analytics data.</span>{" "}
              This includes IP address, browser type, device information, pages viewed,
              referring URLs, and similar diagnostic data used to operate and secure the
              service.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">Cookies and advertising measurement.</span>{" "}
              We use cookies and similar technologies, including the Meta Pixel and Meta
              Conversions API, to measure advertising performance. These tools may process
              page views, checkout events, and purchase events, along with cookie
              identifiers, IP address, browser user agent, and a hashed version of your
              email address. You can control cookies through your browser settings.
            </li>
          </ul>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            How We Use Information
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            We use personal information to:
          </p>
          <ul className="mt-4 list-disc pl-5 space-y-2 text-[16px] leading-relaxed text-[#444]">
            <li>Provide and maintain the AI video generation service.</li>
            <li>Process subscriptions and billing.</li>
            <li>Send login links and other transactional emails, such as account and billing messages.</li>
            <li>Improve the service, including reliability, security, and product quality.</li>
            <li>Measure advertising performance.</li>
            <li>Comply with legal obligations and enforce our terms.</li>
          </ul>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Third-Party Service Providers
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            We share information with service providers only so they can perform services
            for Creafy. They process that information under their own terms and privacy
            policies.
          </p>
          <ul className="mt-4 list-disc pl-5 space-y-3 text-[16px] leading-relaxed text-[#444]">
            <li>
              <span className="font-semibold text-[#1a1a1a]">Stripe</span> processes
              payments and subscriptions. Stripe collects payment card details. Creafy
              receives subscription status and related billing records, not full card
              numbers.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">Supabase</span> provides
              authentication and the database that stores accounts and service data.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">HeyGen</span> provides AI
              video generation. Scripts and generation settings needed to create a video
              are sent to HeyGen.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">Vercel</span> hosts and
              delivers the Creafy website and application.
            </li>
            <li>
              <span className="font-semibold text-[#1a1a1a]">Meta</span> provides
              advertising measurement through the Meta Pixel and Conversions API, including
              on Facebook and Instagram. Meta receives the event and technical data
              described above so we can understand which ads lead people to Creafy.
            </li>
          </ul>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Data Retention and Security
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            We keep personal information for as long as your account is active and for as
            long as needed to provide Creafy, complete transactions, and meet legal, tax,
            and accounting duties. When you request deletion, we delete or de-identify your
            personal information, including your account, scripts, and generated videos
            stored by Creafy. We may retain limited billing and transaction records where
            the law requires it, and information needed to prevent fraud or to establish,
            exercise, or defend legal claims. Copies in routine backups are removed as
            those backups expire.
          </p>
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            We protect personal information with administrative and technical safeguards
            appropriate to the service, including access controls and encrypted connections
            (HTTPS). Payment card numbers are handled by Stripe and are not stored on
            Creafy servers. No method of transmission or storage is completely secure, and
            we cannot guarantee absolute security.
          </p>

          <h2
            id="your-rights"
            className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight scroll-mt-6"
          >
            Your Rights and Data Deletion
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            Any person whose information we hold — including customers, website visitors,
            and people who reached Creafy through Meta, Facebook, or Instagram — may
            request:
          </p>
          <ul className="mt-4 list-disc pl-5 space-y-2 text-[16px] leading-relaxed text-[#444]">
            <li>Access to the personal information we hold about them.</li>
            <li>Correction of inaccurate personal information.</li>
            <li>Complete deletion of their Creafy account and personal data.</li>
          </ul>

          <div className="mt-6 rounded-xl bg-[#F6F6F8] border border-[#E8E8EC] px-5 py-5 md:px-6">
            <h3 className="text-[17px] font-bold text-[#1a1a1a]">
              How to request access, correction, or deletion
            </h3>
            <ol className="mt-3 list-decimal pl-5 space-y-2 text-[16px] leading-relaxed text-[#444]">
              <li>
                Email{" "}
                <a href={`mailto:${CONTACT_EMAIL}?subject=Data%20Deletion%20Request`} className="text-[#1a1a1a] underline">
                  {CONTACT_EMAIL}
                </a>
                . No login is required.
              </li>
              <li>
                Use the subject line &quot;Data Deletion Request&quot; for deletion, or
                &quot;Privacy Request&quot; for access or correction.
              </li>
              <li>
                Include the email address associated with your Creafy account and say
                whether you want access, correction, or complete deletion of your account
                and personal data.
              </li>
              <li>
                We may reply to confirm that you control that email address before we
                complete the request.
              </li>
            </ol>
            <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
              We will respond within 30 days. A deletion request removes your Creafy
              account and the personal data associated with it, including your email,
              authentication data, scripts, and generated videos we store, except for the
              limited records described under Data Retention and Security.
            </p>
          </div>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Children&apos;s Privacy
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            Creafy is not intended for children. We do not knowingly collect personal
            information from anyone under 13, or under 16 where that higher minimum age
            applies. If you believe a child has given us personal information, email{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-[#1a1a1a] underline">
              {CONTACT_EMAIL}
            </a>{" "}
            and we will delete it.
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Changes to This Policy
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            We may update this Privacy Policy from time to time. When we do, we will
            change the Effective Date at the top of this page. The current version is
            always published at{" "}
            <a href="https://creafy.ai/privacy-policy" className="text-[#1a1a1a] underline">
              https://creafy.ai/privacy-policy
            </a>
            . Please review this page periodically for updates.
          </p>

          <h2 className="mt-10 text-[22px] font-bold text-[#1a1a1a] tracking-tight">
            Contact Us
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#444]">
            Questions about this Privacy Policy, and requests to access, correct, or
            delete your account and personal data, can be sent to:
          </p>
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            Creafy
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
          <p className="mt-4 text-[16px] leading-relaxed text-[#444]">
            We respond to privacy and data-deletion requests within 30 days.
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
