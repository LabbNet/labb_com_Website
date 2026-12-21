import type { Metadata } from "next";
import { CppGuideChecks } from "@/components/CppGuideChecks";
import { GUIDE_CSS, GUIDE_HTML } from "@/lib/cppGuide";

export const metadata: Metadata = { title: "CPP Home", robots: { index: false, follow: false } };

// CPP portal Home: the CPP Member Guidebook. CPP members land here each time they sign in.
export default function CppHome() {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: GUIDE_CSS }} />
      <div className="cppg" dangerouslySetInnerHTML={{ __html: GUIDE_HTML }} />
      <CppGuideChecks />
    </>
  );
}
