import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { ConnectDrawer } from "@/components/visual/ConnectDrawer";
import { JsonLd } from "@/components/ui";
import { Tracker } from "@/components/Tracker";
import { AskWidget } from "@/components/AskWidget";
import { CompleteScreening } from "@/components/CompleteScreening";
import { site , founderLd } from "@/lib/site";

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: { default: "Rapid Drug Testing for Employers | Labb", template: "%s | Labb" },
  description: site.description,
  applicationName: "Labb",
  openGraph: { type: "website", siteName: "Labb", locale: "en_US", images: [{ url: "/og.png", width: 1200, height: 630, alt: "Labb rapid drug testing" }] },
  twitter: { card: "summary_large_image" },
  // Keeps the existing Google Search Console property verified after the move.
  verification: { google: "2YCpYL0HidDAmCxRYDBt_xTzsLvvo2AOdKVwlXd06L4", other: { "msvalidate.01": "069D8ACB77BCE38560F4DD5A8B228317" } },
  robots: process.env.NEXT_PUBLIC_NOINDEX === "true" ? { index: false, follow: false } : { index: true, follow: true },
};

export const viewport: Viewport = { themeColor: "#cf743c", width: "device-width", initialScale: 1 };

const gtm = process.env.NEXT_PUBLIC_GTM_ID;
// Google Analytics 4 / Google Ads tag (gtag.js).
const GA_ID = "G-JQLC0MHC0R";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {gtm && (
          <Script id="gtm" strategy="afterInteractive">
            {`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${gtm}');`}
          </Script>
        )}
        <Script id="gtag-src" src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`} strategy="afterInteractive" />
        <Script id="gtag" strategy="afterInteractive">
          {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}window.gtag=gtag;gtag('js',new Date());gtag('config','${GA_ID}');${gtm ? "" : `
(function(){var p=dataLayer.push;dataLayer.push=function(){for(var i=0;i<arguments.length;i++){var o=arguments[i];if(o&&typeof o==='object'&&!('length' in o)&&typeof o.event==='string'&&o.event.indexOf('gtm.')!==0){var e={};for(var k in o){if(k!=='event')e[k]=o[k];}gtag('event',o.event,e);}}return p.apply(dataLayer,arguments);};})();`}`}
        </Script>
        <a href="#main" className="skip">Skip to content</a>
        <Header />
        <main id="main">{children}</main>
        <CompleteScreening />
        <Footer />
        <ConnectDrawer />
        <Tracker />
        <AskWidget />
        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@type": "Organization",
            "@id": `${site.url}/#org`,
            name: "Labb",
            legalName: "Ramsey Diagnostics Corporation",
            alternateName: ["Ramsey Diagnostics Corporation d/b/a Labb", "Ramsey Diagnostics"],
            description: "Ramsey Diagnostics Corporation d/b/a Labb makes drug testing software (Labb Station, LabbHR, LabbPO), digital rapid drug test kits read by the patented Labb Station reader (US Patent 10,340,032), and training for employers, clinics and collection sites, TPAs, treatment programs and corrections agencies.",
            foundingDate: site.foundingDate,
            founder: founderLd,
            knowsAbout: ["Workplace drug testing", "Rapid drug testing", "Oral fluid drug testing", "Urine drug testing", "Drug test reader technology", "Drug testing software", "Background screening", "Drug testing compliance"],
            brand: { "@type": "Brand", name: "Labb" },
            url: site.url,
            logo: `${site.url}/brand/labb-logo.png`,
            email: site.email,
            telephone: "+1-877-868-9967",
            address: {
              "@type": "PostalAddress",
              streetAddress: site.address.street,
              addressLocality: site.address.city,
              addressRegion: site.address.region,
              postalCode: site.address.postal,
              addressCountry: site.address.country,
            },
            contactPoint: { "@type": "ContactPoint", telephone: "+1-877-868-9967", contactType: "sales", areaServed: "US" },
          }}
        />
      </body>
    </html>
  );
}
